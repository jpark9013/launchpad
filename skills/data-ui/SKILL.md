---
name: data-ui
description: Dashboards, charts, tables, forms, filters, calendars and boards: libraries, states and phone layouts. Read for screens that show or collect a lot.
---

# Screens full of data

- Charts: `recharts` for the usual kinds, `uplot` for tens of thousands of points, `d3` only for something unusual. Tables with sorting and filters: `@tanstack/react-table`. Long lists: `@tanstack/react-virtual`. Forms: `react-hook-form` with `zod`. Dragging: `@dnd-kit/react`. Dates: `date-fns`, or `Intl` when that's enough.
- Choose the chart by the question: change over time is a line, comparison is bars from zero, parts of a whole is one stacked bar. Label directly, and never use color alone.
- Every view has four states with real words: nothing yet, loading, failed, and too much. Each says what to do next.
- At 390px a wide table becomes a list of rows with the two or three values that matter, and a filter bar becomes one button.
- The server filters, sorts and pages. The address holds the filters, so a view can be shared and survives a reload.
- Forms check in the browser for speed and on the server for truth, keep what was typed when something fails, and put the message beside the field.
- One control height for the whole app, in one shared class. A toolbar that doesn't fit at 390px becomes equal columns or one button, never a row with one left over.
- Changes show at once and are taken back with an explanation if the server refuses.
