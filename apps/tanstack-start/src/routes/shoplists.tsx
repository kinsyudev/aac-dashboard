import { createFileRoute, Outlet } from "@tanstack/react-router";

import { authGateQueryOptions } from "~/lib/auth-gate";

export const Route = createFileRoute("/shoplists")({
  loader: ({ context }) => {
    return context.queryClient.fetchQuery(
      context.trpc.auth.requireMember.queryOptions(
        undefined,
        authGateQueryOptions,
      ),
    );
  },
  component: ShoplistsLayout,
});

function ShoplistsLayout() {
  return <Outlet />;
}
