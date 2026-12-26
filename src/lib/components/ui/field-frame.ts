/**
 * One field frame for every admin text control (5.2, from Tonbab's
 * `ui/input`): 8px radius, a hairline border, and on focus a
 * ring-coloured border with a 3px ring at half strength. An invalid
 * field (`aria-invalid="true"`) gets the same ring in red.
 *
 * Height is not here: single-line fields take `--admin-control-h`
 * (44px on touch screens, 32px with a mouse from md; app.css).
 * Used by ui/textarea, ui/input-group and the kit's TextInput, Textarea
 * and Select, so they cannot drift apart.
 */
export const FIELD_FRAME =
  "rounded-lg border border-input bg-card text-foreground transition-colors hover:border-ring/60";

/** Focus, invalid and disabled states for a control that is the frame. */
export const FIELD_STATES =
  "outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 disabled:cursor-not-allowed disabled:opacity-50";

/** The same states for a frame that wraps the control (input group). */
export const FIELD_GROUP_STATES =
  "has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-3 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[aria-invalid=true]]:border-destructive has-[[aria-invalid=true]]:ring-3 has-[[aria-invalid=true]]:ring-destructive/20 has-[:disabled]:opacity-50";
