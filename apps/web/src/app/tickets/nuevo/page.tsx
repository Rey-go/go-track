'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@/components/ui';
import { errorMessage, idempotencyKey, unwrap, useApi, useProjects } from '@/lib/api';
import { PRIORITY_LABEL, TYPE_LABEL } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function NewTicket() {
  const api = useApi();
  const router = useRouter();
  const qc = useQueryClient();
  const { projects } = useProjects();
  const open = projects.filter((p) => p.status !== 'closed');
  const [key] = useState(idempotencyKey);
  const [form, setForm] = useState({
    projectId: '',
    type: 'incident' as Schema<'TicketType'>,
    priority: 'P3' as Schema<'Priority'>,
    title: '',
    description: '',
    module: '',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const projectId = form.projectId || (open.length === 1 ? open[0]!.id : '');

  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/tickets', {
          params: { header: { 'Idempotency-Key': key } },
          body: {
            projectId,
            type: form.type,
            priority: form.priority,
            title: form.title.trim(),
            description: form.description.trim(),
            ...(form.module.trim() ? { module: form.module.trim() } : {}),
          },
        }),
      ),
    onSuccess: (ticket) => {
      void qc.invalidateQueries({ queryKey: ['tickets'] });
      router.replace(`/tickets/${ticket.code}`);
    },
  });

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Nuevo ticket"
        subtitle="Cuéntanos qué pasa: el equipo recibe el aviso al instante."
      />
      <Card>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Proyecto">
            <Select required value={projectId} onChange={(e) => set('projectId', e.target.value)}>
              <option value="">Elige un proyecto</option>
              {open.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo">
              <Select
                value={form.type}
                onChange={(e) => set('type', e.target.value as Schema<'TicketType'>)}
              >
                {Object.entries(TYPE_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Prioridad" hint="P1 solo si la operación está detenida.">
              <Select
                value={form.priority}
                onChange={(e) => set('priority', e.target.value as Schema<'Priority'>)}
              >
                {Object.entries(PRIORITY_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Título">
            <Input
              required
              maxLength={200}
              value={form.title}
              onChange={(e) => set('title', e.target.value)}
              placeholder="Resumen en una línea"
            />
          </Field>
          <Field label="Descripción">
            <Textarea
              required
              rows={6}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Qué pasa, desde cuándo, a quién afecta y cómo reproducirlo."
            />
          </Field>
          <Field label="Módulo (opcional)" hint="Por ejemplo: IBP Demand, S/4 MM, Integración CPI.">
            <Input value={form.module} onChange={(e) => set('module', e.target.value)} />
          </Field>
          {create.error && <ErrorBox message={errorMessage(create.error)} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => router.back()}>
              Cancelar
            </Button>
            <Button type="submit" variant="accent" loading={create.isPending} disabled={!projectId}>
              Crear ticket
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
