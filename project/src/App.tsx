import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { RequireAdmin } from '@/admin/components/RequireAdmin';
import AdminLayout from '@/admin/components/AdminLayout';
import AdminLogin from '@/admin/pages/Login';
import Overview from '@/admin/pages/Overview';
import Products from '@/admin/pages/Products';
import Bundles from '@/admin/pages/Bundles';
import Orders from '@/admin/pages/Orders';
import OrderDetail from '@/admin/pages/OrderDetail';
import Customers from '@/admin/pages/Customers';
import CustomerDetail from '@/admin/pages/CustomerDetail';
import Links from '@/admin/pages/Links';
import Content from '@/admin/pages/Content';
import Policies from '@/admin/pages/Policies';
import EmailNotifications from '@/admin/pages/EmailNotifications';
import StoreSettings from '@/admin/pages/StoreSettings';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route
          path="/admin"
          element={
            <RequireAdmin>
              <AdminLayout />
            </RequireAdmin>
          }
        >
          <Route index element={<Overview />} />
          <Route path="products" element={<Products />} />
          <Route path="bundles" element={<Bundles />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="customers" element={<Customers />} />
          <Route path="customers/:id" element={<CustomerDetail />} />
          <Route path="links" element={<Links />} />
          <Route path="content" element={<Content />} />
          <Route path="policies" element={<Policies />} />
          <Route path="email" element={<EmailNotifications />} />
          <Route path="settings" element={<StoreSettings />} />
        </Route>
        <Route path="*" element={<StorefrontPlaceholder />} />
      </Routes>
    </BrowserRouter>
  );
}

function StorefrontPlaceholder() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white px-6 text-center font-[Montserrat]">
      <p className="text-2xl font-bold tracking-[0.3em]">VELEURA</p>
      <p className="max-w-md text-sm leading-relaxed text-black/60">
        The official VELEURA storefront (exported from Hostinger) will be connected here in the next
        integration phase, using the backend APIs prepared in this project. The owner dashboard is available at /admin.
      </p>
      <a href="/admin" className="v-btn-primary">Owner Dashboard</a>
    </div>
  );
}
