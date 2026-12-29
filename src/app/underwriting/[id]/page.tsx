import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requirePage } from "@/server/auth";
import { getSubmissionDetail } from "@/server/queries";
import { sweep } from "@/server/worker";
import { Workbench } from "./workbench";

export default function ReviewPage({ params }: PageProps<"/underwriting/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1400px] px-5 py-6">
          <div className="h-10 w-72 animate-pulse rounded-lg bg-zinc-100" />
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="h-[70vh] animate-pulse rounded-xl bg-zinc-100" />
            <div className="h-[70vh] animate-pulse rounded-xl bg-zinc-100" />
          </div>
        </div>
      }
    >
      <Review params={params} />
    </Suspense>
  );
}

async function Review({ params }: { params: PageProps<"/underwriting/[id]">["params"] }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await requirePage("review", `/underwriting/${id}`);
  const detail = await getSubmissionDetail(id);
  if (!detail) notFound();
  sweep();
  return <Workbench detail={detail} />;
}
