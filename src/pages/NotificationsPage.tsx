import { useState } from 'react';
import { CheckCheck, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { EmptyState, formatRelativeTimestamp } from '../components/ui/Primitives.tsx';
import {
  deleteNotification,
  markAllNotificationsRead,
  markNotificationRead,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import type { AppNotification, AppView } from '../shared/types.ts';

interface NotificationsPageProps {
  onOpenTarget: (view: AppView, entityId?: string) => void;
}

export function NotificationsPage({ onOpenTarget }: NotificationsPageProps) {
  const { notifications, unreadCount } = useAuth();
  const { notify } = useToast();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busy, setBusy] = useState(false);

  const visible =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  const handleMarkAll = async () => {
    setBusy(true);
    try {
      await markAllNotificationsRead(notifications);
      notify('success', 'All caught up', 'Marked all notifications as read.');
    } catch (err) {
      notify('error', 'Update failed', parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpen = async (n: AppNotification) => {
    if (!n.read) {
      void markNotificationRead(n.id, true).catch(() => undefined);
    }
    const target = (n.linkView as AppView) || 'dashboard';
    onOpenTarget(target, n.entityId || undefined);
  };

  const handleToggleRead = async (n: AppNotification) => {
    try {
      await markNotificationRead(n.id, !n.read);
    } catch (err) {
      notify('error', 'Could not update notification', parseFriendlyError(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteNotification(id);
    } catch (err) {
      notify('error', 'Could not delete notification', parseFriendlyError(err));
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Notifications
          </h1>
          <p className="mt-1.5 text-sm text-[#5A665E]">
            Real-time alerts powered by Cloud Firestore for AI matches, ownership verification, and recovery milestones.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="inline-flex rounded-lg border border-[#DDE5DF] bg-[#F8FAF7] p-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                filter === 'all' ? 'bg-white text-[#303A33] shadow-xs' : 'text-[#5A665E]'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                filter === 'unread' ? 'bg-white text-[#303A33] shadow-xs' : 'text-[#5A665E]'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 ? (
            <button
              type="button"
              onClick={handleMarkAll}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33] hover:bg-[#F8FAF7] disabled:opacity-60 whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[#285943]" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          ) : null}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          description="You will be alerted here when Gemini detects a potential match, when verification questions are ready, or when a handover updates."
          actionLabel={filter === 'unread' ? 'Show all notifications' : 'Open Match Centre'}
          onAction={
            filter === 'unread' ? () => setFilter('all') : () => onOpenTarget('matches')
          }
        />
      ) : (
        <div className="divide-y divide-[#E3EAE4] rounded-2xl border border-[#E3EAE4] bg-white">
          {visible.map((n) => (
            <div
              key={n.id}
              className={`flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between ${
                n.read ? 'bg-white' : 'bg-[#F8FAF7]'
              }`}
            >
              <button
                type="button"
                onClick={() => void handleOpen(n)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5A665E]">
                  <span className={`font-medium capitalize ${n.read ? 'text-[#5A665E]' : 'text-[#285943]'}`}>
                    {n.type.replace(/_/g, ' ')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatRelativeTimestamp(n.createdAt)}
                  </span>
                  {!n.read ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#285943]">Unread</span>
                    </>
                  ) : null}
                </div>
                <p className={`mt-1 text-sm ${n.read ? 'font-medium text-[#303A33]' : 'font-semibold text-[#173728]'}`}>
                  {n.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#5A665E]">{n.body}</p>
              </button>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                <button
                  type="button"
                  onClick={() => void handleToggleRead(n)}
                  className="text-xs font-medium text-[#285943] hover:underline whitespace-nowrap"
                >
                  {n.read ? 'Mark unread' : 'Mark read'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(n.id)}
                  aria-label="Delete notification"
                  className="rounded-md p-1.5 text-[#5A665E] hover:bg-[#EDF2EE] hover:text-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
