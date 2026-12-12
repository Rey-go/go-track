'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Clock,
  MessageSquare,
  Receipt,
  Ticket,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, Empty, PageHeader, Spinner, cx } from '@/components/ui';
import { unwrap, useApi } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

const ICON: Record<Schema<'NotificationCategory'>, React.ComponentType<{ className?: string }>> = {
  tickets: Ticket,
  mentions: MessageSquare,
  sla: AlertTriangle,
  time: Clock,
  billing: Receipt,
};

export default function NotificationsPage() {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list', unreadOnly],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/notifications', {
          params: {
            query: { limit: 30, cursor: pageParam, ...(unreadOnly ? { unread: true } : {}) },
          },
        }),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const markRead = useMutation({
    mutationFn: (body: Schema<'MarkReadRequest'>) =>
      unwrap(api.POST('/notifications/read', { body })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const unread = list.data?.pages[0]?.unreadCount ?? 0;

  return (
    <>
      <PageHeader
        title="Notificaciones"
        subtitle={unread ? `${unread} sin leer` : 'Todo al día'}
        actions={
          <>
            <Button variant="secondary" onClick={() => setUnreadOnly(!unreadOnly)}>
              {unreadOnly ? 'Ver todas' : 'Solo sin leer'}
            </Button>
            <Button
              variant="secondary"
              disabled={!unread}
              loading={markRead.isPending}
              onClick={() => markRead.mutate({ all: true })}
            >
              <CheckCheck className="size-4" /> Marcar todo leído
            </Button>
          </>
        }
      />
      <Card>
        {list.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Bell className="size-10" />} title="No hay notificaciones" />
        ) : (
          <ul className="-mx-4 -my-4 divide-y divide-slate-100">
            {rows.map((n) => {
              const Icon = ICON[n.category];
              return (
                <li key={n.id}>
                  <button
                    onClick={() => {
                      if (!n.readAt) markRead.mutate({ ids: [n.id] });
                      if (n.link) router.push(n.link);
                    }}
                    className={cx(
                      'flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50',
                      !n.readAt && 'bg-amber-50/40',
                    )}
                  >
                    <span
                      className={cx(
                        'mt-0.5 grid size-9 shrink-0 place-items-center rounded-full',
                        n.priority === 'critical'
                          ? 'bg-red-100 text-red-600'
                          : n.priority === 'high'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-navy-50 text-navy-700',
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cx(
                          'block text-sm',
                          n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900',
                        )}
                      >
                        {n.title}
                      </span>
                      <span className="block text-sm text-slate-500">{n.body}</span>
                      <span className="mt-0.5 block text-xs text-slate-400">
                        {timeAgo(n.createdAt)}
                      </span>
                    </span>
                    {!n.readAt && (
                      <span
                        className="mt-2 size-2.5 rounded-full bg-amber-500"
                        aria-label="Sin leer"
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="mt-4 text-center">
            <Button
              variant="secondary"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Cargar más
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
