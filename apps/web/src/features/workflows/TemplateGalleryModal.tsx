import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { workflowApi } from "@/api/resources"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "./templates"

type TemplateGalleryModalProps = {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

const difficultyClass = (difficulty: WorkflowTemplate["difficulty"]) => {
  switch (difficulty) {
    case "Starter":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
    case "Intermediate":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300"
    case "Advanced":
      return "bg-violet-500/15 text-violet-700 dark:text-violet-300"
  }
}

export const TemplateGalleryModal = ({ projectId, open, onOpenChange }: TemplateGalleryModalProps) => {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<WorkflowTemplate["id"]>("simple-ai-review")
  const [name, setName] = useState("Simple AI Prompt → Review → Output")

  const selected = WORKFLOW_TEMPLATES.find((t) => t.id === selectedId) ?? WORKFLOW_TEMPLATES[0]

  const create = useMutation({
    mutationFn: async () => {
      const created = await workflowApi.create(projectId, name.trim(), selected.description)
      const def = selected.build(created.workflowId, name.trim())
      if (def) {
        const draft = await workflowApi.getDraft(projectId, created.workflowId)
        await workflowApi.putDraft(projectId, created.workflowId, draft.revision, def)
      }
      return created
    },
    onSuccess: (workflow) => {
      void queryClient.invalidateQueries({ queryKey: ["workflows", projectId] })
      onOpenChange(false)
      toast.success(`Created "${workflow.name}"`)
      navigate(`/projects/${projectId}/workflows/${workflow.workflowId}`)
    },
    onError: () => {
      toast.error("Failed to create workflow from template")
    },
  })

  const pickTemplate = (template: WorkflowTemplate) => {
    setSelectedId(template.id)
    setName(template.id === "blank" ? "" : template.name)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Create a new workflow</DialogTitle>
          <DialogDescription>
            Pick a starter template (already wired with friendly node labels) or start from a blank canvas.
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[52vh] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
          {WORKFLOW_TEMPLATES.map((template) => {
            const active = template.id === selectedId
            return (
              <button
                key={template.id}
                type="button"
                onClick={() => pickTemplate(template)}
                className={cn(
                  "flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-all hover:border-primary/60 hover:bg-accent/40",
                  active && "border-primary bg-primary/5 ring-2 ring-primary/25",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold leading-snug">{template.name}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                      difficultyClass(template.difficulty),
                    )}
                  >
                    {template.difficulty}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{template.description}</p>
                <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
                  <Badge variant="outline" className="text-[10px]">
                    {template.nodeCount} {template.nodeCount === 1 ? "node" : "nodes"}
                  </Badge>
                  {template.tags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="text-[10px]">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </button>
            )
          })}
        </div>
        <div className="flex flex-col gap-1.5 pt-2">
          <Label htmlFor="wf-template-name">Workflow name</Label>
          <Input
            id="wf-template-name"
            placeholder="e.g. My AI Workflow"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Creating…" : "Create & Open"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
