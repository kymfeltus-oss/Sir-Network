export type LiveSocialProfile = {
  id: number;
  handle: string;
  name: string;
  avatar: string;
  bio: string;
  website?: string;
  private: boolean;
  posts: number;
  followers: number;
  following_count: number;
  following: boolean;
  follow_request_pending: boolean;
  can_view: boolean;
  official?: boolean;
  is_me?: boolean;
};

export type LiveSocialChatMessage = {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  pinned?: boolean;
};

export type LiveSocialSupporter = { sender: string; coins: number; gifts: number };

export type LiveSocialFeed = {
  live: boolean;
  sessionStatus?: string;
  title?: string;
  chat: LiveSocialChatMessage[];
  supporters: LiveSocialSupporter[];
  viewerCount: number;
};

export type LiveSocialParticipant = {
  id: string;
  role: 'host' | 'guest';
  status: string;
  displayName: string;
  handle?: string | null;
};

export type LiveSocialChatSettings = {
  enabled: boolean;
  readOnly: boolean;
  slowModeSeconds: number;
  blockedKeywords?: string[];
};

export type LiveSocialModerationMessage = LiveSocialChatMessage & {
  hidden: boolean;
  authorBlocked: boolean;
};
