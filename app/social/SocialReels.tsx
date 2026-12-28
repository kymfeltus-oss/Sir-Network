'use client';

import Link from 'next/link';
import { PostMenu } from './FeedParts';
import { VideoStage } from './PostMedia';
import { Avatar, FounderBadge, isFounder, mediaUrl, postMedia, profileHref, type FeedItem, type FeedUser, type PostAction, type SafetyActions } from './SocialShared';
import { SocialIcon } from './SocialIcons';
import css from './Feed.module.css';

/** Full-screen vertical feed: one 9:16 Reel per swipe, actions down the right side. */
export default function SocialReels({ items, me, signInHref, onAction, onComments, onShare, onDelete, onReport, onBlock }: SafetyActions & { items: FeedItem[]; me: FeedUser | null; signInHref: string; onAction: PostAction; onComments: (item: FeedItem) => void; onShare: (item: FeedItem) => void }) {
  const signIn = () => { window.location.href = signInHref; };
  return <>{items.map(item => {
    const handle = item.owner_handle || 'member';
    const caption = [item.title, item.body].filter(Boolean).join(' · ');
    return <article className={css.reel} key={item.id} aria-label={`Reel from @${handle}`}>
      <div className={css.reelBox}>
        <VideoStage className={css.reelStage} src={mediaUrl(postMedia(item).ids[0])} alt={item.title || `Reel from @${handle}`} canLike={Boolean(me)} onLike={() => onAction(item, 'like', true)}>
          <div className={css.reelInfo}>
            <div className={css.reelOwner}><Link href={profileHref(handle)} className={css.avatarLink} tabIndex={-1} aria-hidden="true"><Avatar src={item.owner_avatar} name={item.owner_name || handle} size={34} /></Link><Link href={profileHref(handle)} className={css.handleLink}>{handle}</Link>{isFounder(handle) ? <FounderBadge /> : null}</div>
            {caption ? <p>{caption}</p> : null}
          </div>
        </VideoStage>
        <div className={css.reelRail}>
          <button type="button" className={item.liked ? css.liked : ''} aria-pressed={Boolean(item.liked)} aria-label={item.liked ? 'Unlike' : 'Like'} onClick={() => me ? onAction(item, 'like') : signIn()}><SocialIcon name="heart" /><span>{Number(item.likes || 0).toLocaleString()}</span></button>
          <button type="button" aria-label="Comments" onClick={() => onComments(item)}><SocialIcon name="comment" /><span>{Number(item.comments || 0).toLocaleString()}</span></button>
          <button type="button" aria-label="Send in a message" onClick={() => onShare(item)}><SocialIcon name="share" /></button>
          <button type="button" className={item.saved ? css.saved : ''} aria-pressed={Boolean(item.saved)} aria-label={item.saved ? 'Remove from saved' : 'Save'} onClick={() => me ? onAction(item, 'save') : signIn()}><SocialIcon name="bookmark" /></button>
          <PostMenu item={item} me={me} signInHref={signInHref} onAction={onAction} onShare={onShare} onDelete={onDelete} onReport={onReport} onBlock={onBlock} />
        </div>
      </div>
    </article>;
  })}</>;
}
