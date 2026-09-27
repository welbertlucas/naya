import { AuthCallback } from "./callback";

// Destino dos links de acesso e de troca de senha enviados por e-mail.
export default function AuthCallbackPage() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <AuthCallback />
    </main>
  );
}
