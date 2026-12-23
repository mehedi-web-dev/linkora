const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getGroupsCollection,
  getGroupMembersCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const {
  NOTIFICATION_TYPES,
  createNotification,
  notifyUsers,
} = require('../utils/notifications');

const router = express.Router();

const VALID_PRIVACIES = new Set(['public', 'private']);
const VALID_ROLES = new Set(['owner', 'admin', 'moderator', 'member']);
const ASSIGNABLE_ROLES = new Set(['admin', 'moderator', 'member']);
const ROLE_RANK = {
  owner: 4,
  admin: 3,
  moderator: 2,
  member: 1,
};

const MAX_NAME_LENGTH = 100;
const MIN_NAME_LENGTH = 2;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_URL_LENGTH = 500;

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateUrlField(rawValue, fieldName) {
  if (typeof rawValue !== 'string') {
    return { error: `${fieldName} must be a string` };
  }
  const trimmed = rawValue.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    return { error: `${fieldName} must be at most ${MAX_URL_LENGTH} characters` };
  }
  if (trimmed !== '' && !isValidHttpUrl(trimmed)) {
    return { error: `${fieldName} must be a valid http or https URL` };
  }
  return { value: trimmed };
}

function validateGroupInput(body, { isUpdate = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const parsed = {};

  if (body.name !== undefined) {
    if (typeof body.name !== 'string') {
      return { error: 'name must be a string' };
    }
    const trimmed = body.name.trim();
    if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
      return {
        error: `name must be between ${MIN_NAME_LENGTH} and ${MAX_NAME_LENGTH} characters`,
      };
    }
    parsed.name = trimmed;
  } else if (!isUpdate) {
    return { error: 'Group name is required' };
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string') {
      return { error: 'description must be a string' };
    }
    const trimmed = body.description.trim();
    if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
      return {
        error: `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
      };
    }
    parsed.description = trimmed;
  } else if (!isUpdate) {
    parsed.description = '';
  }

  const rawAvatar = body.avatar !== undefined ? body.avatar : body.avatarUrl;
  if (rawAvatar !== undefined) {
    const res = validateUrlField(rawAvatar, 'avatar');
    if (res.error) return { error: res.error };
    parsed.avatar = res.value;
  } else if (!isUpdate) {
    parsed.avatar = '';
  }

  const rawCover = body.cover !== undefined ? body.cover : body.coverUrl;
  if (rawCover !== undefined) {
    const res = validateUrlField(rawCover, 'cover');
    if (res.error) return { error: res.error };
    parsed.cover = res.value;
  } else if (!isUpdate) {
    parsed.cover = '';
  }

  if (body.privacy !== undefined) {
    if (typeof body.privacy !== 'string' || !VALID_PRIVACIES.has(body.privacy)) {
      return { error: 'privacy must be "public" or "private"' };
    }
    parsed.privacy = body.privacy;
  } else if (!isUpdate) {
    parsed.privacy = 'public';
  }

  return { parsed };
}

function formatGroup(group, { memberCount = 0, myMembership = null, creator = null } = {}) {
  return {
    id: String(group._id),
    name: group.name,
    description: group.description || '',
    avatar: group.avatar || '',
    cover: group.cover || '',
    privacy: group.privacy,
    creatorId: String(group.creatorId),
    creator,
    memberCount,
    myRole: myMembership && myMembership.status === 'accepted' ? myMembership.role : null,
    membershipStatus: myMembership ? myMembership.status : 'none',
    createdAt: group.createdAt,
    updatedAt: group.updatedAt || group.createdAt,
  };
}

async function getUsersMap(usersCol, ids) {
  if (ids.length === 0) {
    return new Map();
  }
  const uniqueIds = Array.from(new Set(ids)).map((id) => toUserObjectId(id));
  const docs = await usersCol
    .find({ _id: { $in: uniqueIds } }, { projection: { passwordHash: 0 } })
    .toArray();

  return new Map(docs.map((doc) => [String(doc._id), formatUser(doc)]));
}

async function getGroupsEnrichment(groups, meId) {
  if (groups.length === 0) {
    return [];
  }

  const membersCol = await getGroupMembersCollection();
  const usersCol = await getUsersCollection();
  const groupIds = groups.map((g) => String(g._id));

  const [acceptedDocs, myMemberships, usersMap] = await Promise.all([
    membersCol.find({ groupId: { $in: groupIds }, status: 'accepted' }).toArray(),
    membersCol.find({ groupId: { $in: groupIds }, userId: meId }).toArray(),
    getUsersMap(
      usersCol,
      groups.map((g) => String(g.creatorId))
    ),
  ]);

  const countByGroup = new Map();
  for (const m of acceptedDocs) {
    const gId = String(m.groupId);
    countByGroup.set(gId, (countByGroup.get(gId) || 0) + 1);
  }

  const myByGroup = new Map(myMemberships.map((m) => [String(m.groupId), m]));

  return groups.map((g) => {
    const gId = String(g._id);
    return formatGroup(g, {
      memberCount: countByGroup.get(gId) || 0,
      myMembership: myByGroup.get(gId) || null,
      creator: usersMap.get(String(g.creatorId)) || null,
    });
  });
}

async function findGroupAndActorMembership(groupId, meId) {
  if (!ObjectId.isValid(groupId)) {
    return { status: 400, error: 'Invalid group ID' };
  }

  const groupsCol = await getGroupsCollection();
  const group = await groupsCol.findOne({ _id: toUserObjectId(groupId) });
  if (!group) {
    return { status: 404, error: 'Group not found' };
  }

  const membersCol = await getGroupMembersCollection();
  const actorMembership = await membersCol.findOne({
    groupId: String(group._id),
    userId: meId,
    status: 'accepted',
  });

  return { group, actorMembership, groupsCol, membersCol };
}

router.use(authenticate);

/**
 * POST /api/groups
 * Create a new group and assign creator as owner.
 */
router.post('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { parsed, error } = validateGroupInput(req.body);
    if (error) {
      return res.status(400).json({ error });
    }

    const groupsCol = await getGroupsCollection();
    const membersCol = await getGroupMembersCollection();
    const usersCol = await getUsersCollection();
    const now = new Date();

    const groupDoc = {
      name: parsed.name,
      description: parsed.description,
      avatar: parsed.avatar,
      cover: parsed.cover,
      privacy: parsed.privacy,
      creatorId: meId,
      createdAt: now,
      updatedAt: now,
    };

    const result = await groupsCol.insertOne(groupDoc);
    const groupId = String(result.insertedId);

    const ownerMembership = {
      groupId,
      userId: meId,
      role: 'owner',
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
    };
    await membersCol.insertOne(ownerMembership);

    const creatorDoc = await usersCol.findOne(
      { _id: toUserObjectId(meId) },
      { projection: { passwordHash: 0 } }
    );

    return res.status(201).json({
      group: formatGroup(
        { ...groupDoc, _id: result.insertedId },
        {
          memberCount: 1,
          myMembership: ownerMembership,
          creator: creatorDoc ? formatUser(creatorDoc) : null,
        }
      ),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/groups/me and GET /api/groups/mine
 * List groups the current user is an accepted member of.
 */
async function handleMyGroups(req, res) {
  try {
    const meId = String(req.user.id);
    const membersCol = await getGroupMembersCollection();
    const groupsCol = await getGroupsCollection();

    const myMemberships = await membersCol
      .find({ userId: meId, status: 'accepted' })
      .toArray();

    if (myMemberships.length === 0) {
      return res.json({ groups: [] });
    }

    const groupObjectIds = myMemberships.map((m) => toUserObjectId(m.groupId));
    const groupDocs = await groupsCol
      .find({ _id: { $in: groupObjectIds } })
      .sort({ createdAt: -1 })
      .toArray();

    const groups = await getGroupsEnrichment(groupDocs, meId);
    return res.json({ groups });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.get('/me', handleMyGroups);
router.get('/mine', handleMyGroups);

/**
 * GET /api/groups/search?q=... and GET /api/groups?q=...
 * Search groups by name or description.
 */
async function handleSearchGroups(req, res) {
  try {
    const meId = String(req.user.id);
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const groupsCol = await getGroupsCollection();

    const query = rawQuery
      ? {
          $or: [
            { name: new RegExp(escapeRegex(rawQuery), 'i') },
            { description: new RegExp(escapeRegex(rawQuery), 'i') },
          ],
        }
      : {};

    const docs = await groupsCol
      .find(query)
      .sort({ createdAt: -1 })
      .limit(25)
      .toArray();

    const groups = await getGroupsEnrichment(docs, meId);
    return res.json({ groups });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.get('/search', handleSearchGroups);
router.get('/', handleSearchGroups);

/**
 * GET /api/groups/:id
 * Retrieve group details.
 */
router.get('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid group ID' });
    }

    const groupsCol = await getGroupsCollection();
    const group = await groupsCol.findOne({ _id: toUserObjectId(id) });
    if (!group) {
      return res.status(404).json({ error: 'Group not found' });
    }

    const [enriched] = await getGroupsEnrichment([group], meId);
    return res.json({ group: enriched });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/groups/:id and PUT /api/groups/:id
 * Update group metadata (owner or admin only).
 */
async function handleUpdateGroup(req, res) {
  try {
    const meId = String(req.user.id);
    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, groupsCol } = found;
    if (!actorMembership || !['owner', 'admin'].includes(actorMembership.role)) {
      return res.status(403).json({
        error: 'Forbidden: only group owners and admins can update group settings',
      });
    }

    const { parsed, error } = validateGroupInput(req.body, { isUpdate: true });
    if (error) {
      return res.status(400).json({ error });
    }

    const updates = {
      ...parsed,
      updatedAt: new Date(),
    };

    await groupsCol.updateOne({ _id: group._id }, { $set: updates });
    const [enriched] = await getGroupsEnrichment([{ ...group, ...updates }], meId);

    return res.json({ group: enriched });
  } catch (err) {
    return handleRouteError(res, err);
  }
}

router.patch('/:id', handleUpdateGroup);
router.put('/:id', handleUpdateGroup);

/**
 * DELETE /api/groups/:id
 * Delete a group and its memberships (owner only).
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, groupsCol, membersCol } = found;
    if (!actorMembership || actorMembership.role !== 'owner') {
      return res.status(403).json({
        error: 'Forbidden: only the group owner can delete this group',
      });
    }

    await groupsCol.deleteOne({ _id: group._id });
    if (typeof membersCol.deleteMany === 'function') {
      await membersCol.deleteMany({ groupId: String(group._id) });
    }

    return res.json({ message: 'Group deleted successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/groups/:id/join
 * Join a public group immediately or request to join a private group.
 */
router.post('/:id/join', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid group ID' });
    }

    const groupsCol = await getGroupsCollection();
    const group = await groupsCol.findOne({ _id: toUserObjectId(id) });
    if (!group) {
      return res.status(404).json({ error: 'Group not found' });
    }

    const membersCol = await getGroupMembersCollection();
    const existing = await membersCol.findOne({
      groupId: String(group._id),
      userId: meId,
    });

    if (existing) {
      const msg =
        existing.status === 'accepted'
          ? 'You are already a member of this group'
          : 'You already have a pending join request for this group';
      return res.status(409).json({ error: msg });
    }

    const now = new Date();
    const status = group.privacy === 'public' ? 'accepted' : 'pending';
    const doc = {
      groupId: String(group._id),
      userId: meId,
      role: 'member',
      status,
      createdAt: now,
      updatedAt: now,
    };

    await membersCol.insertOne(doc);

    if (status === 'pending') {
      const managers = await membersCol
        .find({
          groupId: String(group._id),
          status: 'accepted',
          role: { $in: ['owner', 'admin', 'moderator'] },
        })
        .toArray();
      await notifyUsers(
        managers.map((m) => String(m.userId)),
        {
          actorId: meId,
          type: NOTIFICATION_TYPES.GROUP_JOIN_REQUEST,
          entityId: group._id,
          message: `requested to join ${group.name}`,
        }
      );
    }

    return res.status(status === 'accepted' ? 201 : 202).json({
      message:
        status === 'accepted'
          ? 'Joined group successfully'
          : 'Join request submitted',
      membership: {
        groupId: doc.groupId,
        userId: doc.userId,
        role: doc.role,
        status: doc.status,
      },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({
        error: 'Membership or join request already exists',
      });
    }
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/groups/:id/leave
 * Leave a group (non-owner members only).
 */
router.post('/:id/leave', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { actorMembership, membersCol } = found;
    if (!actorMembership) {
      return res.status(404).json({ error: 'You are not a member of this group' });
    }

    if (actorMembership.role === 'owner') {
      return res.status(400).json({
        error: 'Group owner cannot leave; delete the group instead',
      });
    }

    await membersCol.deleteOne({ _id: actorMembership._id });
    return res.json({ message: 'Left group successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/groups/:id/members
 * List accepted members of a group (private groups require membership).
 */
router.get('/:id/members', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (group.privacy === 'private' && !actorMembership) {
      return res.status(403).json({
        error: 'Forbidden: only members can view private group members',
      });
    }

    const memberDocs = await membersCol
      .find({ groupId: String(group._id), status: 'accepted' })
      .toArray();

    const usersCol = await getUsersCollection();
    const usersMap = await getUsersMap(
      usersCol,
      memberDocs.map((m) => String(m.userId))
    );

    const members = memberDocs
      .map((m) => ({
        userId: String(m.userId),
        user: usersMap.get(String(m.userId)) || null,
        role: m.role,
        joinedAt: m.updatedAt || m.createdAt,
      }))
      .sort((a, b) => (ROLE_RANK[b.role] || 0) - (ROLE_RANK[a.role] || 0));

    return res.json({ members });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/groups/:id/requests
 * List pending join requests (owner, admin, moderator only).
 */
router.get('/:id/requests', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (
      !actorMembership ||
      !['owner', 'admin', 'moderator'].includes(actorMembership.role)
    ) {
      return res.status(403).json({
        error: 'Forbidden: insufficient permissions to view join requests',
      });
    }

    const pendingDocs = await membersCol
      .find({ groupId: String(group._id), status: 'pending' })
      .toArray();

    const usersCol = await getUsersCollection();
    const usersMap = await getUsersMap(
      usersCol,
      pendingDocs.map((m) => String(m.userId))
    );

    const requests = pendingDocs.map((m) => ({
      requestId: String(m._id),
      userId: String(m.userId),
      user: usersMap.get(String(m.userId)) || null,
      requestedAt: m.createdAt,
    }));

    return res.json({ requests });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/groups/:id/requests/:userId/approve
 * Approve a pending join request (owner, admin, moderator only).
 */
router.post('/:id/requests/:userId/approve', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { userId } = req.params;

    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (
      !actorMembership ||
      !['owner', 'admin', 'moderator'].includes(actorMembership.role)
    ) {
      return res.status(403).json({
        error: 'Forbidden: insufficient permissions to approve join requests',
      });
    }

    const pending = await membersCol.findOne({
      groupId: String(group._id),
      userId: String(userId),
      status: 'pending',
    });

    if (!pending) {
      return res.status(404).json({ error: 'Pending join request not found' });
    }

    const updatedAt = new Date();
    await membersCol.updateOne(
      { _id: pending._id },
      { $set: { status: 'accepted', role: 'member', updatedAt } }
    );

    await createNotification({
      recipientId: userId,
      actorId: meId,
      type: NOTIFICATION_TYPES.GROUP_REQUEST_APPROVED,
      entityId: group._id,
      message: `approved your request to join ${group.name}`,
    });

    return res.json({
      message: 'Join request approved',
      membership: {
        groupId: String(group._id),
        userId: String(userId),
        role: 'member',
        status: 'accepted',
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/groups/:id/requests/:userId/reject
 * Reject a pending join request (owner, admin, moderator only).
 */
router.post('/:id/requests/:userId/reject', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { userId } = req.params;

    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (
      !actorMembership ||
      !['owner', 'admin', 'moderator'].includes(actorMembership.role)
    ) {
      return res.status(403).json({
        error: 'Forbidden: insufficient permissions to reject join requests',
      });
    }

    const pending = await membersCol.findOne({
      groupId: String(group._id),
      userId: String(userId),
      status: 'pending',
    });

    if (!pending) {
      return res.status(404).json({ error: 'Pending join request not found' });
    }

    await membersCol.deleteOne({ _id: pending._id });

    await createNotification({
      recipientId: userId,
      actorId: meId,
      type: NOTIFICATION_TYPES.GROUP_REQUEST_REJECTED,
      entityId: group._id,
      message: `declined your request to join ${group.name}`,
    });

    return res.json({ message: 'Join request rejected' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * PATCH /api/groups/:id/members/:userId/role
 * Update a member's role (owner can set admin/moderator/member; admin can set moderator/member).
 */
router.patch('/:id/members/:userId/role', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { userId } = req.params;
    const { role } = req.body || {};

    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    if (typeof role !== 'string' || !VALID_ROLES.has(role) || !ASSIGNABLE_ROLES.has(role)) {
      return res.status(400).json({
        error: 'role must be "admin", "moderator", or "member"',
      });
    }

    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (!actorMembership || !['owner', 'admin'].includes(actorMembership.role)) {
      return res.status(403).json({
        error: 'Forbidden: insufficient permissions to change member roles',
      });
    }

    const target = await membersCol.findOne({
      groupId: String(group._id),
      userId: String(userId),
      status: 'accepted',
    });
    if (!target) {
      return res.status(404).json({ error: 'Member not found' });
    }

    if (target.role === 'owner') {
      return res.status(403).json({ error: 'Forbidden: cannot change owner role' });
    }

    if (
      actorMembership.role === 'admin' &&
      (target.role === 'admin' || role === 'admin')
    ) {
      return res.status(403).json({
        error: 'Forbidden: only the owner can manage admin roles',
      });
    }

    const updatedAt = new Date();
    await membersCol.updateOne({ _id: target._id }, { $set: { role, updatedAt } });

    await createNotification({
      recipientId: userId,
      actorId: meId,
      type: NOTIFICATION_TYPES.GROUP_ROLE_CHANGED,
      entityId: group._id,
      message: `changed your role in ${group.name} to ${role}`,
    });

    return res.json({
      message: 'Member role updated',
      membership: {
        groupId: String(group._id),
        userId: String(userId),
        role,
        status: 'accepted',
      },
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/groups/:id/members/:userId
 * Remove a member from the group enforcing role hierarchy.
 */
router.delete('/:id/members/:userId', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { userId } = req.params;

    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const found = await findGroupAndActorMembership(req.params.id, meId);
    if (found.error) {
      return res.status(found.status).json({ error: found.error });
    }

    const { group, actorMembership, membersCol } = found;
    if (
      !actorMembership ||
      !['owner', 'admin', 'moderator'].includes(actorMembership.role)
    ) {
      return res.status(403).json({
        error: 'Forbidden: insufficient permissions to remove members',
      });
    }

    const target = await membersCol.findOne({
      groupId: String(group._id),
      userId: String(userId),
      status: 'accepted',
    });
    if (!target) {
      return res.status(404).json({ error: 'Member not found' });
    }

    if (target.role === 'owner') {
      return res.status(403).json({ error: 'Forbidden: cannot remove the group owner' });
    }

    if (ROLE_RANK[actorMembership.role] <= ROLE_RANK[target.role]) {
      return res.status(403).json({
        error: 'Forbidden: cannot remove a member with equal or higher role',
      });
    }

    await membersCol.deleteOne({ _id: target._id });

    await createNotification({
      recipientId: userId,
      actorId: meId,
      type: NOTIFICATION_TYPES.GROUP_MEMBER_REMOVED,
      entityId: group._id,
      message: `removed you from ${group.name}`,
    });

    return res.json({ message: 'Member removed successfully' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
