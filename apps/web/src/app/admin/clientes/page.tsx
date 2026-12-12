'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ClientFields, EMPTY_CLIENT } from '@/components/client-form';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  PageHeader,
  Spinner,
  Table,
} from '@/components/ui';
import { errorMessage, unwrap, useApi, useClients, usePeople, usePermissions } from '@/lib/api';

export default function ClientsPage() {
  const { clients, isLoading, error } = useClients();
  const { can } = usePermissions();
  const { name } = usePeople();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle="Clientes, sus contratos y las reglas de SLA que se aplican a cada ticket."
        actions={
          can('clients:manage') && (
            <Button variant="accent" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> Nuevo cliente
            </Button>
          )
        }
      />
      <Card>
        {error && <ErrorBox message={errorMessage(error)} />}
        {isLoading ? (
          <Spinner />
        ) : clients.length === 0 ? (
          <Empty icon={<Building2 className="size-10" />} title="Aún no hay clientes" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Zona horaria</th>
                <th>Delivery Manager</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td>
                    <Link
                      href={`/admin/clientes/${c.id}`}
                      className="font-medium text-navy-700 hover:underline"
                    >
                      {c.name}
                    </Link>
                    <span className="ml-2 font-mono text-xs text-slate-400">{c.code}</span>
                  </td>
                  <td className="text-slate-600">{c.timezone}</td>
                  <td className="text-slate-600">
                    {c.managerIds.map((id) => name(id) ?? 'Usuario').join(', ') || '—'}
                  </td>
                  <td>
                    <Badge tone={c.status === 'active' ? 'green' : 'slate'}>
                      {c.status === 'active' ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {creating && <NewClient onClose={() => setCreating(false)} />}
    </>
  );
}

function NewClient({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const router = useRouter();
  const [draft, setDraft] = useState(EMPTY_CLIENT);
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/clients', {
          body: {
            code: draft.code,
            name: draft.name.trim(),
            timezone: draft.timezone,
            businessHours: draft.businessHours,
            ...(draft.country ? { country: draft.country } : {}),
          },
        }),
      ),
    onSuccess: (client) => {
      void qc.invalidateQueries({ queryKey: ['clients'] });
      router.push(`/admin/clientes/${client.id}`);
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Nuevo cliente"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={create.isPending}
            disabled={!draft.code || !draft.name.trim()}
            onClick={() => create.mutate()}
          >
            Crear cliente
          </Button>
        </>
      }
    >
      <ClientFields value={draft} onChange={setDraft} />
      {create.error && <ErrorBox message={errorMessage(create.error)} />}
    </Dialog>
  );
}
