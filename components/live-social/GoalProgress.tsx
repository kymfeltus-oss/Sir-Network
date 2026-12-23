import { GOAL_MILESTONES, goalPercent } from '../../lib/live/goal';
import styles from './GoalProgress.module.css';

/* The gift goal's bar with its 25%, 50% and 100% marks, shared by the viewer room and the cockpit. */
export default function GoalProgress({ currentCents, targetCents }: { currentCents: number; targetCents: number }) {
  const percent = goalPercent(currentCents, targetCents);
  const filled = Math.min(100, percent);
  return <div className={styles.progress}>
    <div className={styles.track} role="progressbar" aria-label="Gift goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={filled} aria-valuetext={`${percent}%`}><span style={{ width: `${filled}%` }} /></div>
    <div className={styles.marks} aria-hidden="true">{GOAL_MILESTONES.map(mark => <span key={mark} data-reached={percent >= mark} style={{ left: `${mark}%` }}>{mark}%</span>)}</div>
  </div>;
}
