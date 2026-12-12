'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, UserPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from '@/components/ui';
import { errorMessage, idempotencyKey, unwrap, useApi, useMe, usePermissions } from '@/lib/api';
import { ROLE_LABEL, USER_STATUS_LABEL, timeAgo } from '@/lib/format';
import type { Schema } from '@go-track/sdk';

export default function UsersPage() {
  const api = useApi();
  const { can } = usePermissions();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Schema<'User'> | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const users = useInfiniteQuery({
    queryKey: ['users', 'admin', q, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/users', {
          params: {
            query: {
              limit: 50,
              cursor: pageParam,
              ...(q ? { q } : {}),
              ...(status ? { status: status as Schema<'UserStatus'> } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const rows = users.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <>
      <PageHeader
        title="Usuarios"
        subtitle="Quién entra a go-track y qué puede ver. Solo se invitan correos de los dominios permitidos."
        actions={
          <Button variant="accent" onClick={() => setInviting(true)}>
            <UserPlus className="size-4" /> Invitar
          </Button>
        }
      />
      <Card>
        <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_12rem]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Buscar por nombre o correo"
              className="pl-9"
              aria-label="Buscar"
            />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Estado">
            <option value="">Todos los estados</option>
            {Object.entries(USER_STATUS_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {users.error && <ErrorBox message={errorMessage(users.error)} />}
        {users.isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty icon={<Users className="size-10" />} title="No hay usuarios con estos filtros" />
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Persona</th>
                <th>Roles</th>
                <th>Estado</th>
                <th>Último acceso</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>
                    <p className="font-medium text-slate-900">{u.displayName}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {u.roles.length ? (
                        u.roles.map((r) => (
                          <Badge key={r} tone={r === 'client' ? 'blue' : 'navy'}>
                            {ROLE_LABEL[r]}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400">Sin rol</span>
                      )}
                    </div>
                  </td>
                  <td>
                    <Badge
                      tone={
                        u.status === 'active' ? 'green' : u.status === 'invited' ? 'amber' : 'slate'
                      }
                    >
                      {USER_STATUS_LABEL[u.status]}
                    </Badge>
                  </td>
                  <td className="text-slate-500">
                    {u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'Nunca'}
                  </td>
                  <td className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(u)}>
                      Editar
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {users.hasNextPage && (
          <div className="mt-4 text-center">
            <Button
              variant="secondary"
              loading={users.isFetchingNextPage}
              onClick={() => void users.fetchNextPage()}
            >
              Cargar más
            </Button>
          </div>
        )}
      </Card>
      {inviting && (
        <InviteUser onClose={() => setInviting(false)} canAssign={can('roles:assign')} />
      )}
      {editing && (
        <EditUser user={editing} onClose={() => setEditing(null)} canAssign={can('roles:assign')} />
      )}
    </>
  );
}

function useRoles() {
  const api = useApi();
  return useQuery({
    queryKey: ['roles'],
    staleTime: 600_000,
    queryFn: () => unwrap(api.GET('/roles')),
  });
}

function RolePicker({
  value,
  onChange,
}: {
  value: Schema<'RoleKey'>[];
  onChange: (roles: Schema<'RoleKey'>[]) => void;
}) {
  const roles = useRoles();
  if (roles.isLoading) return <Spinner />;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">Roles</legend>
      {(roles.data?.data ?? []).map((r) => (
        <label key={r.key} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-navy-900"
            checked={value.includes(r.key)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, r.key] : value.filter((k) => k !== r.key))
            }
          />
          <span>
            <span className="font-medium text-slate-800">{r.name}</span>
            {r.external && (
              <Badge tone="blue" className="ml-1">
                Externo
              </Badge>
            )}
            <span className="block text-xs text-slate-500">{r.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function InviteUser({ onClose, canAssign }: { onClose: () => void; canAssign: boolean }) {
  const api = useApi();
  const qc = useQueryClient();
  const [key] = useState(idempotencyKey);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roles, setRoles] = useState<Schema<'RoleKey'>[]>(['consultant']);
  const invite = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/users', {
          params: { header: { 'Idempotency-Key': key } },
          body: {
            email: email.trim(),
            displayName: displayName.trim(),
            roles: canAssign ? roles : [],
          },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Invitar a go-track"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            loading={invite.isPending}
            disabled={!email.trim() || !displayName.trim()}
            onClick={() => invite.mutate()}
          >
            Invitar
          </Button>
        </>
      }
    >
      <Field label="Correo" hint="Debe ser una cuenta Microsoft de un dominio permitido.">
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="nombre@go-scm.com"
        />
      </Field>
      <Field label="Nombre">
        <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </Field>
      {canAssign && <RolePicker value={roles} onChange={setRoles} />}
      {invite.error && <ErrorBox message={errorMessage(invite.error)} />}
    </Dialog>
  );
}

function EditUser({
  user,
  onClose,
  canAssign,
}: {
  user: Schema<'User'>;
  onClose: () => void;
  canAssign: boolean;
}) {
  const api = useApi();
  const qc = useQueryClient();
  const me = useMe();
  const [roles, setRoles] = useState<Schema<'RoleKey'>[]>(user.roles);
  const [displayName, setDisplayName] = useState(user.displayName);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      if (displayName.trim() !== user.displayName)
        await unwrap(
          api.PATCH('/users/{userId}', {
            params: { path: { userId: user.id } },
            body: { displayName: displayName.trim() },
          }),
        );
      if (canAssign && [...roles].sort().join() !== [...user.roles].sort().join())
        await unwrap(
          api.PUT('/users/{userId}/roles', {
            params: { path: { userId: user.id } },
            body: { roles },
          }),
        );
    },
    onSuccess: done,
  });
  const setStatus = useMutation({
    mutationFn: (status: 'active' | 'suspended' | 'deactivated') =>
      unwrap(
        api.PATCH('/users/{userId}', { params: { path: { userId: user.id } }, body: { status } }),
      ),
    onSuccess: done,
  });
  const self = me.data?.id === user.id;

  return (
    <Dialog
      open
      onClose={onClose}
      title={user.displayName}
      footer={
        <>
          {!self &&
            (user.status === 'suspended' || user.status === 'deactivated' ? (
              <Button
                variant="secondary"
                loading={setStatus.isPending}
                onClick={() => setStatus.mutate('active')}
              >
                Reactivar
              </Button>
            ) : (
              <Button
                variant="danger"
                loading={setStatus.isPending}
                onClick={() => setStatus.mutate('suspended')}
              >
                Suspender acceso
              </Button>
            ))}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-500">{user.email}</p>
      <Field label="Nombre">
        <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </Field>
      {canAssign ? (
        <RolePicker value={roles} onChange={setRoles} />
      ) : (
        <p className="text-sm text-slate-500">No tienes permiso para cambiar roles.</p>
      )}
      {(save.error || setStatus.error) && (
        <ErrorBox message={errorMessage(save.error ?? setStatus.error)} />
      )}
    </Dialog>
  );
}
