import Link from "next/link";
import { confirmEmailLink } from "./actions";
import { Logo } from "@/components/brand/Logo";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Alert } from "@/components/ui/Alert";

const LABELS: Record<string, { title: string; desc: string; button: string }> = {
  recovery: {
    title: "Restablecer contraseña",
    desc: "Haz clic en continuar para crear una nueva contraseña en Firplak CRM.",
    button: "Continuar",
  },
  invite: {
    title: "Aceptar invitación",
    desc: "Haz clic en continuar para activar tu cuenta y definir tu contraseña.",
    button: "Activar cuenta",
  },
};

export default async function ConfirmEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string; next?: string }>;
}) {
  const { token_hash: tokenHash, type = "recovery", next = "/" } = await searchParams;
  const copy = LABELS[type] ?? {
    title: "Confirmar acceso",
    desc: "Haz clic en continuar para validar tu enlace de acceso.",
    button: "Continuar",
  };

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="glass w-full max-w-sm p-6">
        <Logo height={30} label={false} />
        <h1 className="mt-6 text-xl font-medium">{copy.title}</h1>
        {!tokenHash ? (
          <div className="mt-5 space-y-4">
            <Alert tone="error">El enlace no es válido o está incompleto.</Alert>
            <Link href="/recuperar" className="btn btn-primary w-full">Solicitar un nuevo enlace</Link>
          </div>
        ) : (
          <form action={confirmEmailLink} className="mt-4 space-y-4">
            <p className="text-sm text-muted">{copy.desc}</p>
            <input type="hidden" name="token_hash" value={tokenHash} />
            <input type="hidden" name="type" value={type} />
            <input type="hidden" name="next" value={next} />
            <SubmitButton className="btn btn-primary w-full" pendingText="Verificando…">
              {copy.button}
            </SubmitButton>
          </form>
        )}
      </div>
    </main>
  );
}
