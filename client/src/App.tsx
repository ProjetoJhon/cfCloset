import { Route, Switch, useLocation } from "wouter";
import { useEffect } from "react";
import Protected from "./_core/Protected";
import { useAuth } from "./_core/useAuth";
import { Header, Footer } from "./components/store/Chrome";
import { CartDrawer } from "./components/store/CartDrawer";
import Home from "./pages/Home";
import Category from "./pages/Category";
import Search from "./pages/Search";
import Product from "./pages/Product";
import Checkout from "./pages/Checkout";
import Order from "./pages/Order";
import Account from "./pages/Account";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import VerifyEmail from "./pages/VerifyEmail";
import AdminHome from "./pages/admin/AdminHome";
import AdminProducts from "./pages/admin/AdminProducts";
import AdminOrders from "./pages/admin/AdminOrders";
import AdminUsers from "./pages/admin/AdminUsers";
import { Button } from "./components/ui/button";
import { Link } from "wouter";

/** Volta ao topo a cada troca de rota. */
function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location]);
  return null;
}

/** Área da loja: header + conteúdo + rodapé + gaveta do carrinho. */
function StoreLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <div className="flex-1">{children}</div>
      <Footer />
      <CartDrawer />
    </div>
  );
}

/** Guarda de equipe: admin ou master. */
function StaffOnly({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <div className="p-16 text-center text-sm text-muted-foreground">Carregando…</div>;
  if (!user) return <Login />;
  if (user.role !== "admin" && user.role !== "master") {
    return (
      <main className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="font-display text-3xl">Acesso restrito</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Esta área é da equipe da loja. Sua conta não tem permissão de administrador.
        </p>
        <Button asChild className="mt-6">
          <Link to="/">Voltar para a loja</Link>
        </Button>
      </main>
    );
  }
  return <>{children}</>;
}

/** Guarda exclusiva do master. */
function MasterOnly({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <div className="p-16 text-center text-sm text-muted-foreground">Carregando…</div>;
  if (!user) return <Login />;
  if (user.role !== "master") {
    return (
      <main className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="font-display text-3xl">Só para o master</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Esta área é exclusiva da conta master da loja.
        </p>
        <Button asChild className="mt-6">
          <Link to="/admin">Voltar ao painel</Link>
        </Button>
      </main>
    );
  }
  return <>{children}</>;
}

function NotFound() {
  return (
    <StoreLayout>
      <main className="mx-auto max-w-md px-4 py-24 text-center">
        <p className="eyebrow text-accent-strong">404</p>
        <h1 className="mt-2 font-display text-4xl">Página não encontrada</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          O endereço que você abriu não existe na loja.
        </p>
        <Button asChild className="mt-6">
          <Link to="/">Voltar para a home</Link>
        </Button>
      </main>
    </StoreLayout>
  );
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Switch>
        {/* Loja */}
        <Route path="/">
          <StoreLayout><Home /></StoreLayout>
        </Route>
        <Route path="/categoria/:slug">
          <StoreLayout><Category /></StoreLayout>
        </Route>
        <Route path="/busca">
          <StoreLayout><Search /></StoreLayout>
        </Route>
        <Route path="/produto/:slug">
          <StoreLayout><Product /></StoreLayout>
        </Route>
        <Route path="/checkout">
          <StoreLayout><Checkout /></StoreLayout>
        </Route>
        <Route path="/pedido/:id">
          <StoreLayout>
            <Protected><Order /></Protected>
          </StoreLayout>
        </Route>
        <Route path="/minha-conta">
          <StoreLayout>
            <Protected><Account /></Protected>
          </StoreLayout>
        </Route>

        {/* Autenticação */}
        <Route path="/login">
          <StoreLayout><Login /></StoreLayout>
        </Route>
        <Route path="/cadastro">
          <StoreLayout><Signup /></StoreLayout>
        </Route>
        <Route path="/verificar-email">
          <StoreLayout><VerifyEmail /></StoreLayout>
        </Route>

        {/* Painel */}
        <Route path="/admin">
          <StaffOnly><AdminHome /></StaffOnly>
        </Route>
        <Route path="/admin/produtos">
          <MasterOnly><AdminProducts /></MasterOnly>
        </Route>
        <Route path="/admin/pedidos">
          <StaffOnly><AdminOrders /></StaffOnly>
        </Route>
        <Route path="/admin/usuarios">
          <MasterOnly><AdminUsers /></MasterOnly>
        </Route>

        <Route component={NotFound} />
      </Switch>
    </>
  );
}
