import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

// The track is 32 by 18; a clear layer around it (the ::before) makes the
// tap area at least 44 by 44 even with fractional pixel rounding. Its colours
// come from fh-components.css (fhc-switch): an edge at 3 to 1 against the
// row and a thumb that stands out from the track, off and on, in Day and
// Night and in forced colours (a11y-r2, a11y-m6).
function Switch({
  className,
  size = "default",
  ...props
}: any) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "fhc-switch ui:peer ui:group/switch ui:relative ui:before:absolute ui:before:-inset-x-[8px] ui:before:-inset-y-[15px] ui:data-[size=sm]:before:-inset-x-[12px] ui:data-[size=sm]:before:-inset-y-[17px] ui:inline-flex ui:shrink-0 ui:items-center ui:rounded-[10px] ui:border ui:transition-all ui:outline-none ui:focus-visible:ring-[3px] ui:focus-visible:ring-ring/50 ui:disabled:cursor-not-allowed ui:disabled:opacity-50 ui:data-[size=default]:h-[1.15rem] ui:data-[size=default]:w-8 ui:data-[size=sm]:h-3.5 ui:data-[size=sm]:w-6",
        className
      )}
      {...props}>
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "fhc-switch__thumb ui:pointer-events-none ui:block ui:rounded-[10px] ui:ring-0 ui:transition-transform ui:group-data-[size=default]/switch:size-4 ui:group-data-[size=sm]/switch:size-3 ui:data-[state=checked]:translate-x-[calc(100%-2px)] ui:data-[state=unchecked]:translate-x-0"
        )} />
    </SwitchPrimitive.Root>
  );
}

export { Switch }
