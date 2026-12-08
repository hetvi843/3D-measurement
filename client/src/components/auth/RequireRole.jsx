// ASC 3D Takeoff — role-based route guard.
//
// Layout route element that mirrors the backend requireRole semantics on the client:
// SUPER_ADMIN always passes; otherwise the user's role must be in `roles`. Authenticated
// users who lack the role are sent to /unauthorized (not /login).

import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { hasRole } from '../../utils/user';

export default function RequireRole({ roles }) {
  const { user } = useAuth();
  if (!hasRole(user, roles)) {
    return <Navigate to="/unauthorized" replace />;
  }
  return <Outlet />;
}
