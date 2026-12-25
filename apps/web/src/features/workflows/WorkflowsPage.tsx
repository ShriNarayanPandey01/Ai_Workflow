import { useRef, useState, type ChangeEvent } from "react"
import { useNavigate, useParams } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Download, Upload } from "lucide-react"
import { toast } from "sonner"
import { workflowApi } from "@/api/resources"
import { EmptyState } from "@/components/EmptyState"
import { PageHeader } from "@/components/PageHeader"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TemplateGalleryModal } from "./TemplateGalleryModal"
import { downloadWorkflowPack, exportWorkflowPack, parseAndSanitizeWorkflowPack } from "./workflowPack"

export const WorkflowsPage = () => {
  const { projectId = "" } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const query = useQuery({
    queryKey: ["workflows", projectId],
    queryFn: () => workflowApi.list(projectId),
    enabled: Boolean(projectId),
  })
  const [open, setOpen] = useState(false)
  const [exportingId, setExportingId] = useState<string | null>(null)

  const importPack = useMutation({
    mutationFn: async (file: File) => {
      const text = await file.text()
      const preview = parseAndSanitizeWorkflowPack(text, crypto.randomUUID())
      const created = await workflowApi.create(projectId, preview.name, preview.description || undefined)
      const draft = await workflowApi.getDraft(projectId, created.workflowId)
      const sanitized = parseAndSanitizeWorkflowPack(text, created.workflowId)
      await workflowApi.putDraft(projectId, created.workflowId, draft.revision, sanitized.definition)
      return created
    },
    onSuccess: (created) => {
      toast.success(`Imported "${created.name}"`, {
        description: "Credential references were stripped for safety. Re-attach your own credentials before running.",
      })
      void queryClient.invalidateQueries({ queryKey: ["workflows", projectId] })
      navigate(`/projects/${projectId}/workflows/${created.workflowId}`)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to import workflow pack")
    },
  })

  const handleImportFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    importPack.mutate(file)
  }

  const handleExport = async (workflowId: string, name: string, description?: string | null) => {
    setExportingId(workflowId)
    try {
      const draft = await workflowApi.getDraft(projectId, workflowId)
      const pack = exportWorkflowPack(name, description ?? "", draft.definition)
      downloadWorkflowPack(pack)
      toast.success(`Exported "${name}" pack`, {
        description: "Credentials and tenant IDs were stripped automatically.",
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export workflow pack")
    } finally {
      setExportingId(null)
    }
  }

  if (!projectId) {
    return <p className="text-sm">Select a project</p>
  }

  return (
    <div className="animate-aiw-fade-up space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <PageHeader title="Workflows" actionLabel="New workflow" onAction={() => setOpen(true)} />
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={importPack.isPending}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="mr-1.5 size-3.5" />
          {importPack.isPending ? "Importing…" : "Import Pack"}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Import workflow pack JSON"
          onChange={handleImportFile}
        />
      </div>
      {query.data?.items.length === 0 ? (
        <EmptyState
          title="No workflows"
          description="Pick a ready-made template, import a workflow pack, or start from a blank canvas."
          actionLabel="New workflow"
          onAction={() => setOpen(true)}
        />
      ) : (
        <div className="card-3d overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Published</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="w-28 text-right">Pack</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data?.items.map((workflow) => (
                <TableRow
                  key={workflow.workflowId}
                  className="cursor-pointer transition-colors hover:bg-accent/50"
                  tabIndex={0}
                  onClick={() => navigate(`/projects/${projectId}/workflows/${workflow.workflowId}`)}
                >
                  <TableCell className="font-medium">{workflow.name}</TableCell>
                  <TableCell>{workflow.latestVersion > 0 ? `v${workflow.latestVersion}` : "Draft"}</TableCell>
                  <TableCell>{new Date(workflow.updatedAt).toLocaleString()}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={exportingId === workflow.workflowId}
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleExport(workflow.workflowId, workflow.name, workflow.description)
                      }}
                    >
                      <Download className="mr-1 size-3.5" />
                      Export
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <TemplateGalleryModal projectId={projectId} open={open} onOpenChange={setOpen} />
    </div>
  )
}
