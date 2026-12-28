// BoswellOS page sharing (AGPL-3.0).
// The guest routes, outside Layout and every member hook. App.tsx sends any
// /guest/ path here before it runs a single member-side hook or query.
import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { GoneMessage } from "./code-gate";

const GuestPage = lazy(() => import("./guest-page"));

export function isGuestPath(pathname: string) {
  return pathname === "/guest" || pathname.startsWith("/guest/");
}

export default function GuestRoutes() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/guest/:grantId" element={<GuestPage />} />
        <Route path="/guest/:grantId/:key" element={<GuestPage />} />
        <Route path="*" element={<GoneMessage />} />
      </Routes>
    </Suspense>
  );
}
