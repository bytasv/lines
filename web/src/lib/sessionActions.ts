import { isLinesSession, type SessionMeta } from '@lines/shared';

/** What a session's menu offers, for the sidebar row's ⋮ and a tab's right-click. */
export interface SessionActions {
  /** Runs in the installed app: the actions are listed, greyed out, under a line saying why. */
  locked: boolean;
  /** The listed actions cannot be used: locked, or the session's machine is unreachable. */
  disabled: boolean;
  /** Rename, complete, archive and unarchive are listed. */
  showManage: boolean;
  showDelete: boolean;
  /** "Move to group" is listed. */
  showGroup: boolean;
  /** "Move to group" opens its submenu. */
  canGroup: boolean;
  /**
   * Which actions end the session: an archived one is unarchived or deleted (after a
   * confirm), one with no real prompt yet is deleted outright, any other is completed
   * or archived.
   */
  ending: 'archived' | 'unstarted' | 'started';
}

/**
 * Archive/complete and delete need Full access on a shared machine: a guest without
 * them never gets the controls, rather than ones that answer with an error. A
 * read-only session still lists them, greyed out: hiding them made the session look
 * like it had none, not like it was locked.
 */
export function sessionActions(
  session: Pick<SessionMeta, 'readOnly' | 'archived' | 'nameAuto' | 'role'>,
  {
    mayManage,
    mayDelete,
    hasGroupKey,
    unreachable = false,
    groupsLocally = false,
  }: {
    mayManage: boolean;
    mayDelete: boolean;
    hasGroupKey: boolean;
    unreachable?: boolean;
    /** Grouping moves only the user's own tab: it asks nothing of the session's machine. */
    groupsLocally?: boolean;
  },
): SessionActions {
  const locked = !!session.readOnly;
  const disabled = locked || unreachable;
  // An archived session shows only under Archived, so it has no group to move
  // between until it is unarchived.
  // The coordinator is always there: it is not named, put away or deleted.
  const fixed = isLinesSession(session);
  const showGroup = (groupsLocally || (mayManage && hasGroupKey)) && !fixed && !session.archived;
  return {
    locked,
    disabled,
    showManage: mayManage && !fixed,
    showDelete: mayDelete && !fixed,
    showGroup,
    canGroup: showGroup && (groupsLocally || !disabled),
    ending: session.archived ? 'archived' : session.nameAuto === true ? 'unstarted' : 'started',
  };
}
