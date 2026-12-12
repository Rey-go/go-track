'use client';

import { useState } from 'react';
import { DEV_MODE, useAuth } from '@/lib/auth';
import { GoScmLogo } from './logo';
import { Button, ErrorBox, Textarea } from './ui';

export function SignIn({ error }: { error: string | null }) {
  const { signIn, signInWithToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');

  return (
    <div className="grid min-h-screen place-items-center bg-navy-900 px-4">
      <div className="w-full max-w-sm text-center">
        <GoScmLogo className="mx-auto h-10 w-auto" />
        <h1 className="mt-5 text-3xl font-semibold text-white">
          go<span className="text-amber-500">-</span>track
        </h1>
        <p className="mt-2 text-navy-200">
          Tickets, proyectos, horas, SLA y pagos de{' '}
          <span className="whitespace-nowrap">Go-SCM</span>.
        </p>

        <div className="mt-8 space-y-4 rounded-2xl bg-white p-6 text-left shadow-xl">
          {error && <ErrorBox message={error} />}
          {DEV_MODE ? (
            <>
              <p className="text-sm text-slate-600">
                Modo desarrollo: pega un token de acceso firmado para la API local.
              </p>
              <Textarea
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="eyJhbGciOi…"
              />
              <Button
                className="w-full"
                disabled={!token.trim()}
                onClick={() => signInWithToken(token)}
              >
                Entrar
              </Button>
            </>
          ) : (
            <>
              <Button
                className="h-11 w-full"
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await signIn();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <MicrosoftIcon /> Entrar con Microsoft
              </Button>
              <p className="text-center text-xs text-slate-500">
                Usa tu cuenta de Go. Si no puedes entrar, pide acceso a un administrador.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 21 21" className="size-4" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}
