// ASC 3D Takeoff — route map.
//
// Structure:
//   /login                       public; redirects to "/" when already signed in
//   /forgot-password             public; request a password reset link
//   /reset-password              public; set a new password from an emailed token
//   <RequireAuth>                 everything below requires a session
//     /takeoff                    full-screen 3D takeoff tool (own chrome, no shell)
//     <AppShell>                  sidebar + top bar + breadcrumbs
//       /                         Dashboard (live counts + recent records)
//       /buildings                Buildings list (live)
//       /assets                   Assets list (live)
//       /assessments              Assessments list (live)
//       /reserve-funds            Reserve Fund plans list (live)
//       /reports                  pending — reports are per-assessment on the backend
//       <RequireRole COMPANY_ADMIN>
//         /settings               pending — admin only
//       /unauthorized             role-denied screen
//       *                         NotFound
//
// See docs/FRONTEND_ROUTE_MAP.md for the full audited map and route status.

import React from 'react';
import { Routes, Route } from 'react-router-dom';
import RequireAuth from './components/auth/RequireAuth';
import RequireRole from './components/auth/RequireRole';
import AppShell from './components/layout/AppShell';
import TakeoffApp from './components/TakeoffApp';

import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Dashboard from './pages/Dashboard';
import Projects from './pages/Projects';
import ProjectDetails from './pages/ProjectDetails';
import ProjectForm from './pages/ProjectForm';
import Buildings from './pages/Buildings';
import BuildingDetails from './pages/BuildingDetails';
import BuildingForm from './pages/BuildingForm';
import Assets from './pages/Assets';
import AssetDetails from './pages/AssetDetails';
import AssetForm from './pages/AssetForm';
import Assessments from './pages/Assessments';
import AssessmentDetails from './pages/AssessmentDetails';
import AssessmentForm from './pages/AssessmentForm';
import AssessmentComparison from './pages/AssessmentComparison';
import ReserveFunds from './pages/ReserveFunds';
import ReserveFundForm from './pages/ReserveFundForm';
import ReserveFundDetails from './pages/ReserveFundDetails';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import AssetConfig from './pages/AssetConfig';
import AiConfig from './pages/AiConfig';
import Knowledge from './pages/Knowledge';
import Profile from './pages/Profile';
import ChangePassword from './pages/ChangePassword';
import Users from './pages/Users';
import UserForm from './pages/UserForm';
import UserDetails from './pages/UserDetails';
import Companies from './pages/Companies';
import CompanyForm from './pages/CompanyForm';
import Unauthorized from './pages/Unauthorized';
import NotFound from './pages/NotFound';

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route element={<RequireAuth />}>
        {/* Management shell — the 3D Takeoff tool now lives INSIDE it too so it shares the
            same left sidebar + top bar as the rest of the app (consistent navigation). The
            shell renders the takeoff route full-bleed (no padded main) so the canvas fills. */}
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="/takeoff" element={<TakeoffApp />} />

          {/* Projects — the parent object of the workflow. List/detail readable by any */}
          {/* tenant user; create/edit gated to COMPANY_ADMIN | INSPECTOR (matches the API). */}
          <Route path="/projects" element={<Projects />} />
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/projects/new" element={<ProjectForm />} />
            <Route path="/projects/:id/edit" element={<ProjectForm />} />
          </Route>
          <Route path="/projects/:id" element={<ProjectDetails />} />

          {/* Building Management — list/detail readable by any tenant user; */}
          {/* create/edit gated to COMPANY_ADMIN | INSPECTOR (matches the API). */}
          <Route path="/buildings" element={<Buildings />} />
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/buildings/new" element={<BuildingForm />} />
            <Route path="/buildings/:id/edit" element={<BuildingForm />} />
          </Route>
          <Route path="/buildings/:id" element={<BuildingDetails />} />

          {/* Asset Management — list/detail readable by any tenant user; */}
          {/* create/edit gated to COMPANY_ADMIN | INSPECTOR (matches the API). */}
          <Route path="/assets" element={<Assets />} />
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/assets/new" element={<AssetForm />} />
            <Route path="/assets/:id/edit" element={<AssetForm />} />
          </Route>
          <Route path="/assets/:id" element={<AssetDetails />} />

          {/* Assessment Management — list/detail/comparison readable by any tenant user; */}
          {/* create/edit gated to COMPANY_ADMIN | INSPECTOR (matches the API). The literal */}
          {/* /comparison and /new paths precede /:id so they aren't captured as an id. */}
          <Route path="/assessments" element={<Assessments />} />
          <Route path="/assessments/comparison" element={<AssessmentComparison />} />
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/assessments/new" element={<AssessmentForm />} />
            <Route path="/assessments/:id/edit" element={<AssessmentForm />} />
          </Route>
          <Route path="/assessments/:id" element={<AssessmentDetails />} />

          {/* Reserve Funds — list/detail readable by any tenant user; create/edit gated to */}
          {/* COMPANY_ADMIN | INSPECTOR (matches the API). /new precedes /:id. */}
          <Route path="/reserve-funds" element={<ReserveFunds />} />
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/reserve-funds/new" element={<ReserveFundForm />} />
            <Route path="/reserve-funds/:id/edit" element={<ReserveFundForm />} />
          </Route>
          <Route path="/reserve-funds/:id" element={<ReserveFundDetails />} />

          <Route path="/reports" element={<Reports />} />

          {/* Settings hub — any authenticated user reaches their Profile / Security; the */}
          {/* admin cards inside are individually gated (and hidden when not permitted). */}
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/profile" element={<Profile />} />
          <Route path="/settings/security" element={<ChangePassword />} />

          {/* Settings → Company Management (tenant root) — SUPER_ADMIN only. */}
          <Route element={<RequireRole roles={['SUPER_ADMIN']} />}>
            <Route path="/settings/companies" element={<Companies />} />
            <Route path="/settings/companies/new" element={<CompanyForm />} />
            <Route path="/settings/companies/:id/edit" element={<CompanyForm />} />
          </Route>

          {/* Settings → User Management. List/detail are readable by COMPANY_ADMIN | */}
          {/* INSPECTOR (read-only, matches the API); create/edit require COMPANY_ADMIN. */}
          {/* SUPER_ADMIN passes every gate. /new is static so it outranks /:id. */}
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/settings/users" element={<Users />} />
            <Route path="/settings/users/:id" element={<UserDetails />} />
          </Route>
          <Route element={<RequireRole roles={['COMPANY_ADMIN']} />}>
            <Route path="/settings/users/new" element={<UserForm />} />
            <Route path="/settings/users/:id/edit" element={<UserForm />} />
          </Route>

          {/* Settings → Asset Configuration (Task 12): configurable Category / Type / */}
          {/* Condition / Manufacturer lookups + the shared building ontology. */}
          {/* Settings → AI Configuration: connect an AI provider (OpenAI / Claude / Gemini / */}
          {/* Azure / Local), test it, and choose the default. Keys are stored encrypted on the */}
          {/* server and are never sent to the browser. */}
          {/* Both are COMPANY_ADMIN | INSPECTOR — the two settings an inspector works in — and */}
          {/* match the API gates exactly (see ai.routes.js / assetLookup.routes.js). */}
          <Route element={<RequireRole roles={['COMPANY_ADMIN', 'INSPECTOR']} />}>
            <Route path="/settings/asset-config" element={<AssetConfig />} />
            <Route path="/settings/ai" element={<AiConfig />} />
          </Route>

          {/* SCOUT — the central Knowledge repository. Readable by everyone (that is the point of */}
          {/* shared intelligence); writes are role-gated inside the page. */}
          <Route path="/knowledge" element={<Knowledge />} />

          <Route path="/unauthorized" element={<Unauthorized />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
    </Routes>
  );
}

export default App;
