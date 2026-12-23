{
  "background": "{{ background }}",
  "foreground": "{{ foreground }}",
  "selection": "{{ selection_background }}",
  "cursor": "{{ bright_foreground }}",
  "ansi": [
    "{{ background }}", "{{ red }}", "{{ green }}", "{{ yellow }}",
    "{{ blue }}", "{{ magenta }}", "{{ cyan }}", "{{ foreground }}",
    "{{ muted }}", "{{ bright_red }}", "{{ bright_green }}", "{{ bright_yellow }}",
    "{{ bright_blue }}", "{{ bright_magenta }}", "{{ bright_cyan }}", "{{ bright_foreground }}"
  ],
  "colors": {
    "canvas": "{{ darker_background }}",
    "chrome": "{{ dark_background }}",
    "surface": "{{ background }}",
    "popover": "{{ background }}",
    "raised": "{{ lighter_background }}",
    "hover": "{{ mix background foreground 6% }}",
    "selected": "{{ mix background foreground 10% }}",
    "border": "{{ mix background foreground 14% }}",
    "input": "{{ mix background foreground 24% }}",
    "accent": "{{ accent }}",
    "accent_foreground": "{{ background }}",
    "solid": "{{ accent }}",
    "solid_foreground": "{{ background }}"
  }
}
