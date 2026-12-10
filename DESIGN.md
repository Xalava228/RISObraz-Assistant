---
name: RISОбраз Assistant
description: A teacher workspace linking the weekly schedule to group journals.
colors:
  primary: "#6251d5"
  primary-strong: "#5040c1"
  primary-soft: "#f0edff"
  focus-ring: "#486ed7"
  canvas: "#f5f7fb"
  surface: "#ffffff"
  ink: "#1d2b45"
  muted: "#596b85"
  line: "#e1e6f0"
  line-strong: "#d3dbea"
  dark-canvas: "#141a29"
  dark-surface: "#1d2535"
  dark-sidebar: "#192131"
  dark-ink: "#e9eef8"
  dark-muted: "#bac5d7"
  dark-line: "#354156"
  dark-line-strong: "#46536b"
  dark-primary: "#aa9bff"
  dark-primary-strong: "#c0b5ff"
  dark-primary-soft: "#302c4a"
  dark-focus-ring: "#bcb0ff"
  subject-blue: "#e9f0ff"
  subject-violet: "#f0eaff"
  subject-teal: "#e3f3ee"
  subject-amber: "#fff1d9"
  subject-coral: "#fde9e8"
  grade-five-bg: "#dff3e7"
  grade-five-text: "#14583a"
  grade-four-bg: "#e9f1dc"
  grade-four-text: "#435d22"
  grade-three-bg: "#fff0d6"
  grade-three-text: "#824a05"
  grade-two-bg: "#fce3e4"
  grade-two-text: "#922b33"
typography:
  headline:
    fontFamily: "Segoe UI, Arial, sans-serif"
    fontSize: "26px"
    fontWeight: 650
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Segoe UI, Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 650
  body:
    fontFamily: "Segoe UI, Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Segoe UI, Arial, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    letterSpacing: "0.075em"
rounded:
  chip: "5px"
  nav: "9px"
  control: "8px"
  card: "10px"
  panel: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "7px 12px"
    height: "38px"
  nav-current:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-strong}"
    rounded: "{rounded.nav}"
    padding: "9px 11px"
    height: "44px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 10px"
    height: "39px"
---

# Design System: RISОбраз Assistant

## Overview

**Creative North Star: “The Week as Working Map.”** The interface is a clear, compact admin workspace: pale surfaces, crisp dividers, system typography, and a restrained purple action accent. The weekly schedule is the visual anchor; each subject keeps one identity from its lesson card into its journal.

The persistent navigation and top bar frame the schedule, searchable group catalog, and dense journal matrix. Light and system dark schemes, visible keyboard focus, and reduced-motion behavior are part of the shipped system.

**Key Characteristics:**
- Information first; color marks navigation, subject identity, and status.
- Grade and KTP states have readable labels as well as color.
- Subject tones stay consistent between schedule and journal.

## Colors

The default palette is cool and light; purple marks active navigation and actions, while subject and status colors carry local meaning.

### Primary
- **Violet:** Primary actions and current navigation; a softer tint marks selected controls.
- **Focus:** A distinct blue-violet outline identifies keyboard focus.

### Secondary
- **Subject identity:** Blue, violet, teal, amber, and coral are assigned deterministically from the subject name. Lesson cards use a tint; the journal repeats the tone as a stronger vertical swatch.

### Tertiary
- **Grades:** Four color pairs distinguish marks from excellent through failing.
- **KTP:** Issued and partially issued rows use labeled chips and distinct tinted surfaces.
- **Attendance:** Absences remain explicit text, not color alone.

### Neutral
- Pale blue-gray canvas, white light surfaces, deep navy text, muted blue-gray metadata, and fine cool-gray dividers.
- System dark mode replaces surface, text, divider, accent, focus, and status colors with dark equivalents.

**The Subject Continuity Rule.** Keep a subject's assigned tone identical between its schedule card and journal marker.

## Typography

**Display Font:** None. **Body Font:** Segoe UI, with Arial and sans-serif fallbacks. Labels use the same family; tabular numerals keep times and dates aligned. The hierarchy is compact and direct, with restrained weight changes.

### Hierarchy
- **Headline:** Page titles and workspace headings.
- **Title:** Day, subject, group, and section names.
- **Body:** Navigation, controls, lesson details, and journal content.
- **Label:** Short navigation, column, and state labels.

## Layout

The desktop shell pairs a permanent 244px navigation panel with a flexible workspace and 64px top bar. The seven-day schedule auto-fits columns with a 310px minimum day width. The original RISОбраз interface remains an explicit top-bar action.

Below 760px the navigation becomes a 72px icon rail; below 520px it narrows to 58px and the week grid becomes one column. The journal scrolls in both directions while its date headings stick to the top and student column to the left. Search and page controls stay beside compact group rows.

## Elevation & Depth

The workspace is flat by default. White surfaces, thin borders, and pale subject fills define panels; the selected journal date uses a small inset accent line. Cards have no lifted shadows.

## Shapes

Controls and containers use softly rounded corners. Schedule cards and group rows stay rectangular and grid-aligned; journal cells share borders so the matrix reads as one surface.

## Components

### Navigation
The active section uses a soft purple fill and stronger text. On narrow screens, the brand mark and section icons remain visible while labels are clipped from view.

### Schedule
Lesson cards keep start and end times in a fixed column beside subject, group, and room. Subject tone fills the card header; the current day has its own outline and text badge. Expanding a lesson reveals its journal and lesson tools in context.

### Journal and lesson status
The student-by-date matrix keeps names and dates visible while scrolling, with an accent underline on the selected lesson date. Marks and absences remain readable cell content; grade chips retain numeric marks, and KTP chips read “Выдано” or “Частично выдано.” Controls show a high-contrast keyboard focus outline.

### Group catalog
Search spans the catalog; page controls and short group rows keep the list compact. Each row gives the group name and code priority, with the program as secondary metadata.

## Do's and Don'ts

- Keep the schedule, journal, and group catalog in the same persistent workspace frame.
- Keep status words visible beside grade, attendance, and KTP color treatments in both schemes.
- Preserve the sticky student/date context and visible route back to the original portal.
- Don't assign unrelated colors to the same subject across screens.
- Don't use color alone to communicate a grade, attendance, or KTP state.
- Honor reduced-motion preferences for transitions.