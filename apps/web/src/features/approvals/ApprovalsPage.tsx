import { Link } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CheckCircle2, ExternalLink, PauseCircle, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import { approvalApi, executionApi } from "@/api/resources"
import { EmptyState } from "@/components/EmptyState"
import { PageHeader } from "@/components/PageHeader"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RichOutputViewer } from "@/features/runs/RichOutputViewer"

export const ApprovalsPage = () => {
  const queryClient = useQueryClient()
  const approvalsQuery = useQuery({
    queryKey: ["approvals"],
    queryFn: () => approvalApi.list(),
    refetchInterval: 4000,
  })
  const gatesQuery = useQuery({
    queryKey: ["pending-gates"],
    queryFn: () => approvalApi.listGates(),
    refetchInterval: 4000,
  })

  const decide = useMutation({
    mutationFn: (item: { projectId: string; runId: string; approvalId: string; decision: string }) =>
      approvalApi.decide(item.projectId, item.runId, item.approvalId, item.decision),
    onSuccess: () => {
      toast.success("Decision submitted")
      void queryClient.invalidateQueries({ queryKey: ["approvals"] })
    },
  })

  const approveGate = useMutation({
    mutationFn: (item: { projectId: string; runId: string; nodeId: string; activeVersion: number }) =>
      executionApi.approveNodeGate(item.projectId, item.runId, item.nodeId, {
        selectedVersion: item.activeVersion,
      }),
    onSuccess: () => {
      toast.success("Gate approved — continuing workflow")
      void queryClient.invalidateQueries({ queryKey: ["pending-gates"] })
    },
    onError: () => toast.error("Failed to approve Live AI Gate"),
  })

  const pendingApprovals = approvalsQuery.data?.filter((item) => item.status === "PENDING") ?? []
  const pendingGates = gatesQuery.data ?? []
  const totalPending = pendingApprovals.length + pendingGates.length

  const gatesSection =
    pendingGates.length === 0 ? (
      <EmptyState
        title="No paused Live AI Gates"
        description="Hold any running AI node (or enable 'Pause after this AI step') and it will show up here."
      />
    ) : (
      <div className="grid gap-3 md:grid-cols-2">
        {pendingGates.map((gate) => (
          <div
            key={`${gate.runId}-${gate.nodeId}`}
            className="card-3d flex flex-col gap-2.5 rounded-xl border border-amber-500/40 bg-card p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge className="bg-amber-500 text-white text-[10px]">
                    <PauseCircle className="mr-1 size-3" />
                    Live AI Gate v{gate.activeVersion}
                  </Badge>
                  {gate.provenance === "human_edited" ? (
                    <Badge variant="outline" className="text-[10px]">Edited</Badge>
                  ) : gate.provenance === "ai_regenerated" ? (
                    <Badge variant="outline" className="text-[10px]">Regenerated</Badge>
                  ) : null}
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  Run {gate.runId.slice(0, 8)} · Step {gate.nodeId.slice(0, 8)}
                </p>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {new Date(gate.updatedAt).toLocaleString()}
              </span>
            </div>

            <div className="max-h-48 overflow-auto rounded-lg border bg-muted/15 p-2">
              <RichOutputViewer
                value={gate.output}
                showJsonTab={false}
                compact
                emptyText="No draft preview yet."
              />
            </div>

            <div className="mt-auto flex items-center gap-2 pt-1">
              <Button asChild size="sm" variant="outline" className="flex-1 gap-1">
                <Link to={`/projects/${gate.projectId}/runs/${gate.runId}`}>
                  <ExternalLink className="size-3.5" />
                  Review &amp; Edit
                </Link>
              </Button>
              <Button
                size="sm"
                className="flex-1 gap-1"
                disabled={approveGate.isPending}
                onClick={() => approveGate.mutate(gate)}
              >
                <CheckCircle2 className="size-3.5" />
                Approve v{gate.activeVersion}
              </Button>
            </div>
          </div>
        ))}
      </div>
    )

  const approvalsSection =
    pendingApprovals.length === 0 ? (
      <EmptyState
        title="No pending human approvals"
        description="Human review & approval nodes will appear here when a run waits."
      />
    ) : (
      <div className="grid gap-3 md:grid-cols-2">
        {pendingApprovals.map((item) => (
          <div
            key={item.approvalId}
            className="card-3d flex flex-col gap-2.5 rounded-xl border bg-card p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Badge variant="secondary" className="text-[10px]">
                  <ShieldCheck className="mr-1 size-3" />
                  Human Approval
                </Badge>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  Run{" "}
                  <Link className="underline" to={`/projects/${item.projectId}/runs/${item.runId}`}>
                    {item.runId.slice(0, 8)}
                  </Link>{" "}
                  · Step {item.nodeId.slice(0, 8)}
                </p>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {new Date(item.createdAt).toLocaleString()}
              </span>
            </div>

            <div className="max-h-48 overflow-auto rounded-lg border bg-muted/15 p-2">
              <RichOutputViewer
                value={item.request}
                showJsonTab={false}
                compact
                emptyText="No request payload."
              />
            </div>

            <div className="mt-auto flex items-center gap-2 pt-1">
              <Button
                size="sm"
                className="flex-1"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ ...item, decision: "APPROVE" })}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="flex-1"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ ...item, decision: "REJECT" })}
              >
                Reject
              </Button>
            </div>
          </div>
        ))}
      </div>
    )

  return (
    <div className="animate-aiw-fade-up space-y-4">
      <PageHeader
        title="Needs My Attention"
        description="Unified inbox for paused Live AI Gates and human-in-the-loop approvals."
      />
      {totalPending === 0 ? (
        <EmptyState
          title="All caught up"
          description="Paused Live AI Gates and human approval nodes will appear here when a workflow waits for you."
        />
      ) : (
        <Tabs defaultValue="all" className="space-y-4">
          <TabsList>
            <TabsTrigger value="all">
              All ({totalPending})
            </TabsTrigger>
            <TabsTrigger value="gates">
              Live AI Gates ({pendingGates.length})
            </TabsTrigger>
            <TabsTrigger value="approvals">
              Approvals ({pendingApprovals.length})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="all" className="space-y-4">
            {pendingGates.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Live AI Gates
                </p>
                {gatesSection}
              </div>
            ) : null}
            {pendingApprovals.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Human Approvals
                </p>
                {approvalsSection}
              </div>
            ) : null}
          </TabsContent>
          <TabsContent value="gates">{gatesSection}</TabsContent>
          <TabsContent value="approvals">{approvalsSection}</TabsContent>
        </Tabs>
      )}
    </div>
  )
}
