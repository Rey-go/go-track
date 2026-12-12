'use client';

import { FolderKanban, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { HealthDot, ProjectStatusBadge } from '@/components/badges';
import { NewProjectDialog } from '@/components/project-admin';
import { Button, Card, Empty, ErrorBox, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { errorMessage, usePermissions, useProjects } from '@/lib/api';
import { PROJECT_STATUS_LABEL, formatDate } from '@/lib/format';

export default function ProjectsPage() {
  const { projects, isLoading, error } = useProjects();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('active');
  const [creating, setCreating] = useState(false);
  const { can } = usePermissions();
  const rows = useMemo(() => {
    const text = q.trim().toLowerCase();
    return projects.filter(
      (p) =>
        (!status || p.status === status) &&
        (!text || p.name.toLowerCase().includes(text) || p.code.toLowerCase().includes(text)),
    );
  }, [projects, q, status]);

  return (
    <>
      <PageHeader
        title="Proyectos"
        subtitle="Avance, tickets, equipo y facturación de cada proyecto."
        actions={
          can('projects:create') &&
          can('clients:read') && (
            <Button variant="accent" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Nuevo proyecto
            </Button>
          )
        }
      />
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_12rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por código o nombre"
            className="pl-9"
            aria-label="Buscar"
          />
        </div>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado">
          <option value="">Todos los estados</option>
          {Object.entries(PROJECT_STATUS_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      {error && <ErrorBox message={errorMessage(error)} />}
      {isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Card>
          <Empty
            icon={<FolderKanban className="size-10" />}
            title="No hay proyectos con estos filtros"
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <Link
              key={p.id}
              href={`/proyectos/${p.id}`}
              className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-navy-200 hover:shadow-md"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-xs text-slate-500">{p.code}</span>
                <ProjectStatusBadge status={p.status} />
              </div>
              <h2 className="mt-2 font-semibold text-navy-900 group-hover:underline">{p.name}</h2>
              {p.description && (
                <p className="mt-1 line-clamp-2 text-sm text-slate-500">{p.description}</p>
              )}
              <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                <HealthDot health={p.health} />
                <span>
                  {formatDate(p.startDate)} → {formatDate(p.endDate)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
