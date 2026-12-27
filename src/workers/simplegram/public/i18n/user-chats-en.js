// Тексты страницы «User chats» (UI-05, docs/specs/user-chats.md).

import { adminEn } from './admin-en.js';
import { en } from './en.js';

const countOf = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const chatCount = (count) => countOf(count, 'chat', 'chats');

export const userChatsEn = {
  ...en,
  title: adminEn.title,
  backToChat: adminEn.backToChat,
  loading: 'Loading…',
  loadFailed: "Couldn't load the data.",
  usersTitle: 'Users',
  searchLabel: 'Name or email',
  search: 'Search',
  noUsers: 'No users found.',
  showMore: 'Show more',
  chatCount,
  you: 'you',
  lastSignIn: (time) => `last sign-in ${time}`,
  backToUsers: '← All users',
  noChats: 'No chats. They are deleted when their storage time ends.',
  chatTitle: (time) => `Chat from ${time}`,
  lastMessage: (time) => `last message ${time}`,
  backToUser: '← Back to user',
  emptyFeed: '',
  deleteChat: 'Delete chat',
  deleteChatTitle: 'Delete this chat?',
  deleteChatText: 'All its messages and saved facts will be deleted. This cannot be undone.',
  chatDeleted: 'Chat deleted.',
  chatGone: 'This chat no longer exists.',
  deleteUser: 'Delete user',
  deleteUserTitle: 'Delete this user?',
  deleteUserText: (user, count) =>
    `${user} and ${chatCount(count)} will be deleted. This cannot be undone. The user can sign in again and start from scratch.`,
  userDeleted: 'User deleted.',
  userGone: 'This user no longer exists.',
  deleting: 'Deleting…',
  deleteFailed: "Couldn't delete everything. Try again to finish.",
  cancel: 'Cancel',
};
