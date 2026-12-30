import { createFileRoute, Outlet } from "@tanstack/react-router";

import { authGateQueryOptions } from "~/lib/auth-gate";

export const Route = createFileRoute("/simulator")({
  loader: ({ context }) => {
    return context.queryClient.fetchQuery(
      context.trpc.auth.requireAdmin.queryOptions(
        undefined,
        authGateQueryOptions,
      ),
    );
  },
  component: () => <Outlet />,
});
