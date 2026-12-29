import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/session";
import NavBar from "@/components/NavBar";
import SignOutButton from "@/components/SignOutButton";
import { Card } from "@/components/ui";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionProfile();
  if (!session.user) redirect("/login");

  // Not a redirect to /login: the session is still valid, so the proxy
  // would send it straight back here and loop.
  if (session.removed) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <Card className="p-8 max-w-sm">
          <p className="text-sm text-foreground">
            This account no longer has access. Ask an admin to add you again.
          </p>
          <div className="mt-4 text-sm">
            <SignOutButton />
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <NavBar isAdmin={session.isAdmin} displayName={session.fullName || session.user.email || ""} />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:pb-8">
        {children}
      </main>
    </div>
  );
}
