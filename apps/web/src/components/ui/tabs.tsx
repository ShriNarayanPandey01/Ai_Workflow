import * as React from "react"
import { cn } from "@/lib/utils"

type TabsContextValue = {
  value: string
  setValue: (next: string) => void
}

const TabsContext = React.createContext<TabsContextValue | null>(null)

const useTabsContext = () => {
  const ctx = React.useContext(TabsContext)
  if (!ctx) {
    throw new Error("Tabs components must be used within <Tabs>")
  }
  return ctx
}

type TabsProps = React.ComponentProps<"div"> & {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

export const Tabs = ({
  value: controlledValue,
  defaultValue = "",
  onValueChange,
  className,
  children,
  ...props
}: TabsProps) => {
  const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue)
  const isControlled = controlledValue !== undefined
  const value = isControlled ? controlledValue : uncontrolledValue

  const setValue = React.useCallback(
    (next: string) => {
      if (!isControlled) {
        setUncontrolledValue(next)
      }
      onValueChange?.(next)
    },
    [isControlled, onValueChange],
  )

  const ctx = React.useMemo(() => ({ value, setValue }), [value, setValue])

  return (
    <TabsContext.Provider value={ctx}>
      <div className={cn(className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  )
}

export const TabsList = ({ className, onKeyDown, ...props }: React.ComponentProps<"div">) => {
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) {
      return
    }
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return
    }
    const triggers = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'))
    const index = triggers.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0 || triggers.length === 0) {
      return
    }
    event.preventDefault()
    const nextIndex = event.key === "ArrowRight" ? (index + 1) % triggers.length : (index - 1 + triggers.length) % triggers.length
    triggers[nextIndex]?.focus()
    triggers[nextIndex]?.click()
  }

  return (
    <div
      role="tablist"
      className={cn("inline-flex h-8 items-center gap-1 rounded-md bg-muted p-0.5", className)}
      onKeyDown={handleKeyDown}
      {...props}
    />
  )
}

type TabsTriggerProps = React.ComponentProps<"button"> & {
  value: string
}

export const TabsTrigger = ({ className, value, onClick, type = "button", ...props }: TabsTriggerProps) => {
  const ctx = useTabsContext()
  const active = ctx.value === value
  return (
    <button
      type={type}
      role="tab"
      aria-selected={active}
      data-state={active ? "active" : "inactive"}
      tabIndex={active ? 0 : -1}
      className={cn(
        "inline-flex items-center rounded-sm px-2 py-1 text-xs font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground",
        className,
      )}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) {
          ctx.setValue(value)
        }
      }}
      {...props}
    />
  )
}

type TabsContentProps = React.ComponentProps<"div"> & {
  value: string
}

export const TabsContent = ({ className, value, ...props }: TabsContentProps) => {
  const ctx = useTabsContext()
  if (ctx.value !== value) {
    return null
  }
  return (
    <div
      role="tabpanel"
      data-state="active"
      className={cn("mt-3 outline-none", className)}
      {...props}
    />
  )
}
