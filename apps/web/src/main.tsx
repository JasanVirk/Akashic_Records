import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider, useAuth } from "./auth";
import { AuthPage } from "./pages/AuthPage";
import { ExtensionsPage } from "./pages/ExtensionsPage";
import { LibraryPage } from "./pages/LibraryPage";
import { LibraryTransferPage } from "./pages/LibraryTransferPage";
import { AdminImportPage } from "./pages/AdminImportPage";
import { AdminCataloguePage } from "./pages/AdminCataloguePage";
import { AdminPage } from "./pages/AdminPage";
import { StoryFinderPage } from "./pages/StoryFinderPage";
import { SuggestPage } from "./pages/SuggestPages";
import { CataloguePage } from "./pages/CataloguePage";
import { TitlePage } from "./pages/TitlePage";
import "./styles.css";

// Hash routing keeps the app static-host friendly and needs no extra dependency.
function useHash() {
  const [hash, setHash] = useState(location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(location.hash || "#/");
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function Header() {
  const { user, logout } = useAuth();
  return (
    <header className="top">
      <a href="#/" className="brand">
        Akashic Records
      </a>
      <nav>
        {user ? (
          <>
            <a href="#/library">My library</a>
            <a href="#/library/transfer">Import / export</a>
            <a href="#/suggest">Suggest</a>
            <a href="#/extensions">Extensions</a>
            {user.role === "ADMIN" && (
              <>
                <a href="#/admin">Suggestions</a>
                <a href="#/admin/import">Import</a>
                <a href="#/admin/catalogue">Catalogue</a>
              </>
            )}
            <span className="muted">{user.displayName}</span>
            <button onClick={() => void logout()}>Log out</button>
          </>
        ) : (
          <>
            <a href="#/login">Log in</a>
            <a href="#/register">Register</a>
          </>
        )}
      </nav>
    </header>
  );
}

function Routes() {
  const hash = useHash();
  const { loading } = useAuth();
  const path = hash.replace(/^#/, "").split("?")[0] ?? "/";
  if (loading) return <p aria-busy="true">Loading…</p>;
  if (path === "/login") return <AuthPage mode="login" />;
  if (path === "/register") return <AuthPage mode="register" />;
  if (path === "/story-finder") return <StoryFinderPage />;
  if (path === "/suggest") return <SuggestPage />;
  if (path === "/admin/import") return <AdminImportPage />;
  if (path === "/admin/catalogue") return <AdminCataloguePage />;
  if (path === "/admin") return <AdminPage />;
  if (path === "/extensions") return <ExtensionsPage />;
  if (path === "/library/transfer") return <LibraryTransferPage />;
  if (path === "/library") return <LibraryPage />;
  const m = /^\/title\/([^/]+)$/.exec(path);
  if (m) return <TitlePage id={m[1]!} />;
  return <CataloguePage hash={hash} />;
}

function App() {
  return (
    <AuthProvider>
      <Header />
      <main>
        <Routes />
      </main>
    </AuthProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
