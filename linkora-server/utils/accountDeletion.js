const {
  getUsersCollection,
  getFriendshipsCollection,
  getPostsCollection,
  getReactionsCollection,
  getCommentsCollection,
  getStoriesCollection,
  getGroupsCollection,
  getGroupMembersCollection,
  getNotificationsCollection,
  getConversationsCollection,
  getMessagesCollection,
  getUploadsCollection,
  toUserObjectId,
} = require('./users');
const {
  getCloudinaryConfig,
  destroyCloudinaryAsset,
} = require('./cloudinary');
const {
  cleanupMediaAsset,
  isAssetReferencedElsewhere,
} = require('./mediaLifecycle');

const ROLE_PRIORITY = {
  owner: 0,
  admin: 1,
  moderator: 2,
  member: 3,
};

async function safeGet(getter) {
  try {
    return await getter();
  } catch {
    return null;
  }
}

/**
 * Permanently delete a user and safely clean up all associated data and media.
 * Preserves other users' independent data, transfers or removes owned groups,
 * and protects shared Cloudinary assets referenced elsewhere.
 */
async function deleteUserAccount(userDoc) {
  const meId = String(userDoc._id);
  const meObjId = toUserObjectId(meId);

  const summary = {
    postsDeleted: 0,
    storiesDeleted: 0,
    friendshipsDeleted: 0,
    notificationsDeleted: 0,
    messagesDeleted: 0,
    conversationsUpdated: 0,
    groupsTransferred: 0,
    groupsDeleted: 0,
    mediaCleaned: 0,
    mediaSkippedShared: 0,
    mediaFailed: 0,
  };

  function recordMediaResult(res) {
    if (!res) return;
    if (res.cleaned) summary.mediaCleaned += 1;
    else if (res.skipped) summary.mediaSkippedShared += 1;
    else if (res.error) summary.mediaFailed += 1;
  }

  // 1. Delete user record first so no new sessions/actions can be issued
  const usersCol = await getUsersCollection();
  await usersCol.deleteOne({ _id: meObjId });

  // 2. Clean up profile avatar & cover assets
  if (userDoc.avatarUrl) {
    const res = await cleanupMediaAsset({
      url: userDoc.avatarUrl,
      ownerId: meId,
      expectedPurpose: 'avatar',
      exclude: { userId: meId },
    });
    recordMediaResult(res);
  }
  if (userDoc.coverUrl) {
    const res = await cleanupMediaAsset({
      url: userDoc.coverUrl,
      ownerId: meId,
      expectedPurpose: 'cover',
      exclude: { userId: meId },
    });
    recordMediaResult(res);
  }

  // 3. Delete authored posts, their engagement, user's own reactions/comments, and post media
  const [postsCol, reactionsCol, commentsCol] = await Promise.all([
    safeGet(getPostsCollection),
    safeGet(getReactionsCollection),
    safeGet(getCommentsCollection),
  ]);

  if (postsCol) {
    const allPosts = await postsCol.find({}).toArray();
    const myPosts = allPosts.filter((p) => String(p.authorId) === meId);
    for (const post of myPosts) {
      const postId = String(post._id);
      await postsCol.deleteOne({ _id: post._id });
      summary.postsDeleted += 1;

      if (reactionsCol && typeof reactionsCol.deleteMany === 'function') {
        await reactionsCol.deleteMany({ postId });
      }
      if (commentsCol && typeof commentsCol.deleteMany === 'function') {
        await commentsCol.deleteMany({ postId });
      }
      if (post.media && post.media.url) {
        const res = await cleanupMediaAsset({
          url: post.media.url,
          ownerId: meId,
          expectedPurpose: 'post',
          exclude: { postId },
        });
        recordMediaResult(res);
      }
    }
  }

  if (reactionsCol && typeof reactionsCol.deleteMany === 'function') {
    await reactionsCol.deleteMany({ userId: meId });
  }
  if (commentsCol && typeof commentsCol.deleteMany === 'function') {
    await commentsCol.deleteMany({ authorId: meId });
  }

  // 4. Delete authored stories & clean up story media
  const storiesCol = await safeGet(getStoriesCollection);
  if (storiesCol) {
    const allStories = await storiesCol.find({}).toArray();
    const myStories = allStories.filter((s) => String(s.authorId) === meId);
    for (const story of myStories) {
      const storyId = String(story._id);
      await storiesCol.deleteOne({ _id: story._id });
      summary.storiesDeleted += 1;

      if (story.mediaUrl) {
        const res = await cleanupMediaAsset({
          url: story.mediaUrl,
          ownerId: meId,
          expectedPurpose: 'story',
          exclude: { storyId },
        });
        recordMediaResult(res);
      }
    }
  }

  // 5. Delete friendships & pending friend requests
  const friendshipsCol = await safeGet(getFriendshipsCollection);
  if (friendshipsCol && typeof friendshipsCol.deleteMany === 'function') {
    const res = await friendshipsCol.deleteMany({
      $or: [
        { requesterId: meObjId },
        { recipientId: meObjId },
        { requesterId: meId },
        { recipientId: meId },
      ],
    });
    summary.friendshipsDeleted = res?.deletedCount || 0;
  }

  // 6. Delete notifications involving the user
  const notificationsCol = await safeGet(getNotificationsCollection);
  if (notificationsCol && typeof notificationsCol.deleteMany === 'function') {
    const res = await notificationsCol.deleteMany({
      $or: [{ recipientId: meId }, { actorId: meId }],
    });
    summary.notificationsDeleted = res?.deletedCount || 0;
  }

  // 7. Handle group ownership safely and remove user memberships
  const [groupsCol, membersCol] = await Promise.all([
    safeGet(getGroupsCollection),
    safeGet(getGroupMembersCollection),
  ]);

  if (groupsCol && membersCol) {
    const myMemberships = await membersCol.find({ userId: meId }).toArray();
    for (const membership of myMemberships) {
      if (membership.role === 'owner') {
        const groupIdStr = String(membership.groupId);
        const otherAccepted = await membersCol
          .find({ groupId: groupIdStr, status: 'accepted' })
          .toArray();
        const candidates = otherAccepted
          .filter((m) => String(m.userId) !== meId)
          .sort((a, b) => {
            const roleDiff =
              (ROLE_PRIORITY[a.role] ?? 99) - (ROLE_PRIORITY[b.role] ?? 99);
            if (roleDiff !== 0) return roleDiff;
            return (
              new Date(a.joinedAt || 0).getTime() -
              new Date(b.joinedAt || 0).getTime()
            );
          });

        if (candidates.length > 0) {
          const successor = candidates[0];
          await membersCol.updateOne(
            { _id: successor._id },
            { $set: { role: 'owner', updatedAt: new Date() } }
          );
          await groupsCol.updateOne(
            { _id: toUserObjectId(groupIdStr) },
            { $set: { creatorId: toUserObjectId(String(successor.userId)), updatedAt: new Date() } }
          );
          await membersCol.deleteOne({ _id: membership._id });
          summary.groupsTransferred += 1;
        } else {
          await groupsCol.deleteOne({ _id: toUserObjectId(groupIdStr) });
          await membersCol.deleteMany({ groupId: groupIdStr });
          summary.groupsDeleted += 1;
        }
      } else {
        await membersCol.deleteOne({ _id: membership._id });
      }
    }
  }

  // 8. Delete authored messages & update/prune conversations while preserving others' messages
  const [conversationsCol, messagesCol] = await Promise.all([
    safeGet(getConversationsCollection),
    safeGet(getMessagesCollection),
  ]);

  if (messagesCol && typeof messagesCol.deleteMany === 'function') {
    const msgRes = await messagesCol.deleteMany({ senderId: meId });
    summary.messagesDeleted = msgRes?.deletedCount || 0;
  }

  if (conversationsCol) {
    const userConvs = await conversationsCol
      .find({ participants: meId })
      .toArray();

    for (const conv of userConvs) {
      const remainingParticipants = (conv.participants || []).filter(
        (id) => String(id) !== meId
      );
      if (remainingParticipants.length === 0) {
        await conversationsCol.deleteOne({ _id: conv._id });
        if (messagesCol && typeof messagesCol.deleteMany === 'function') {
          await messagesCol.deleteMany({ conversationId: String(conv._id) });
        }
      } else {
        const updateFields = {
          participants: remainingParticipants,
          updatedAt: new Date(),
        };
        if (conv.lastMessage && String(conv.lastMessage.senderId) === meId) {
          let nextLastMessage = null;
          if (messagesCol) {
            const latest = await messagesCol
              .find({ conversationId: String(conv._id) })
              .sort({ createdAt: -1 })
              .limit(1)
              .toArray();
            if (latest.length > 0) {
              nextLastMessage = {
                messageId: String(latest[0]._id),
                senderId: String(latest[0].senderId),
                content: latest[0].content,
                createdAt: latest[0].createdAt,
              };
            }
          }
          updateFields.lastMessage = nextLastMessage;
        }
        await conversationsCol.updateOne(
          { _id: conv._id },
          { $set: updateFields }
        );
      }
      summary.conversationsUpdated += 1;
    }
  }

  // 9. Clean up any remaining unreferenced upload records owned by the user
  const uploadsCol = await safeGet(getUploadsCollection);
  if (uploadsCol) {
    const myUploads = await uploadsCol.find({ ownerId: meId }).toArray();
    const config = getCloudinaryConfig();
    const cloudName = config?.cloudName || 'demo-cloud';

    for (const upload of myUploads) {
      if (upload.status === 'deleted') {
        await uploadsCol.deleteOne({ _id: upload._id });
        continue;
      }
      if (upload.status === 'cleanup_failed') {
        // Retain failed cleanup record so cron retry can clean Cloudinary later
        continue;
      }

      const candidateUrl = `https://res.cloudinary.com/${cloudName}/${upload.resourceType}/upload/${upload.publicId}`;
      const shared = await isAssetReferencedElsewhere(candidateUrl);
      if (shared) {
        summary.mediaSkippedShared += 1;
        await uploadsCol.deleteOne({ _id: upload._id });
        continue;
      }

      if (config) {
        const destroyRes = await destroyCloudinaryAsset({
          publicId: upload.publicId,
          resourceType: upload.resourceType,
        });
        if (destroyRes.ok) {
          summary.mediaCleaned += 1;
          await uploadsCol.deleteOne({ _id: upload._id });
        } else {
          summary.mediaFailed += 1;
          await uploadsCol.updateOne(
            { _id: upload._id },
            {
              $set: {
                status: 'cleanup_failed',
                cleanupAttempts: (upload.cleanupAttempts || 0) + 1,
                lastCleanupError: destroyRes.error,
                lastCleanupAttemptAt: new Date(),
              },
            }
          );
        }
      } else {
        await uploadsCol.deleteOne({ _id: upload._id });
      }
    }
  }

  return summary;
}

module.exports = {
  deleteUserAccount,
};
