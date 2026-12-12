'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ShieldCheck, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Spinner,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, usePeople, useProjects } from '@/lib/api';
import { formatDate, formatMinutes } from '@/lib/format';

export default function ApprovePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Approve />
    </Suspense>
  );
}

function Approve() {
  const api = useApi();
  const qc = useQueryClient();
  const params = useSearchParams();
  const onlyUser = params.get('userId');
  const { byId: projects } = useProjects();
  const { name } = usePeople();
  const pending = useQuery({
    queryKey: ['time-entries', 'pending', onlyUser],
    queryFn: () =>
      unwrap(
        api.GET('/time-entries', {
          params: { query: { userId: onlyUser ?? 'all', status: 'submitted', limit: 200 } },
        }),
      ),
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      unwrap(
        api.POST('/time-entries/decide', {
          body: {
            ids: [...selected],
            decision,
            ...(decision === 'reject' ? { reason: reason.trim() } : {}),
          },
        }),
      ),
    onSuccess: () => {
      setSelected(new Set());
      setRejecting(false);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['time-entries'] });
    },
  });

  const rows = pending.data?.data ?? [];
  const byPerson = useMemo(() => {
    const map = new Map<string, typeof rows>();
    for (const e of rows) map.set(e.userId, [...(map.get(e.userId) ?? []), e]);
    return [...map.entries()];
  }, [rows]);
  const toggle = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const id of ids)
        if (on) next.add(id);
        else next.delete(id);
      return next;
    });
  const selectedMinutes = rows.filter((e) => selected.has(e.id)).reduce((s, e) => s + e.minutes, 0);

  return (
    <>
      <PageHeader
        title="Aprobar horas"
        subtitle="Horas enviadas por tu equipo que esperan tu revisión."
        actions={
          <>
            <Button
              variant="secondary"
              disabled={selected.size === 0}
              onClick={() => setRejecting(true)}
            >
              <X className="size-4" /> Rechazar
            </Button>
            <Button
              disabled={selected.size === 0}
              loading={decide.isPending && !rejecting}
              onClick={() => decide.mutate('approve')}
            >
              <Check className="size-4" /> Aprobar{' '}
              {selected.size ? `${selected.size} (${formatMinutes(selectedMinutes)})` : ''}
            </Button>
          </>
        }
      />
      {decide.error && <ErrorBox message={errorMessage(decide.error)} />}
      {pending.isLoading ? (
        <Spinner />
      ) : byPerson.length === 0 ? (
        <Card>
          <Empty icon={<ShieldCheck className="size-10" />} title="Nada pendiente">
            Cuando alguien envíe su semana, aparecerá aquí y te llegará un aviso.
          </Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          {byPerson.map(([userId, list]) => {
            const ids = list.map((e) => e.id);
            const all = ids.every((id) => selected.has(id));
            return (
              <Card
                key={userId}
                title={
                  <label className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-4 accent-navy-900"
                      checked={all}
                      onChange={(e) => toggle(ids, e.target.checked)}
                    />
                    {name(userId) ?? 'Persona'}
                  </label>
                }
                action={
                  <span className="text-sm font-medium text-slate-600">
                    {formatMinutes(list.reduce((s, e) => s + e.minutes, 0))}
                  </span>
                }
              >
                <ul className="-mx-4 -my-4 divide-y divide-slate-100">
                  {list.map((e) => (
                    <li key={e.id}>
                      <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-navy-900"
                          checked={selected.has(e.id)}
                          onChange={(ev) => toggle([e.id], ev.target.checked)}
                        />
                        <span className="w-24 shrink-0 text-xs text-slate-500">
                          {formatDate(e.date)}
                        </span>
                        <span className="min-w-0 flex-1 text-sm text-slate-800">
                          {e.description}
                          <span className="block text-xs text-slate-500">
                            {projects.get(e.projectId)?.code ?? 'Proyecto'}
                            {!e.billable && ' · no facturable'}
                          </span>
                        </span>
                        <span className="text-sm font-semibold tabular-nums text-navy-900">
                          {formatMinutes(e.minutes)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
      <Dialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={`Rechazar ${selected.size} registro(s)`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              disabled={!reason.trim()}
              loading={decide.isPending}
              onClick={() => decide.mutate('reject')}
            >
              Rechazar
            </Button>
          </>
        }
      >
        <Field label="Motivo" hint="La persona lo verá junto a las horas rechazadas.">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Falta detalle de la actividad"
          />
        </Field>
      </Dialog>
    </>
  );
}
