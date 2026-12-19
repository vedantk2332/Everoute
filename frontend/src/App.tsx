import React from 'react';
import { RefreshCw } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomerDashboard } from './pages/CustomerDashboard';
import { LoginPage } from './pages/LoginPage';
import { ManagerDashboard } from './pages/ManagerDashboard';
import { RiderDashboard } from './pages/RiderDashboard';

const AppRouter: React.FC = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f8f6]">
        <RefreshCw className="h-5 w-5 animate-spin text-emerald-600" />
      </div>
    );
  }

  if (!user) return <LoginPage />;
  if (user.role === 'manager') return <ManagerDashboard />;
  if (user.role === 'customer') return <CustomerDashboard />;
  return <RiderDashboard />;
};

export const App: React.FC = () => (
  <AuthProvider>
    <AppRouter />
  </AuthProvider>
);

export default App;
