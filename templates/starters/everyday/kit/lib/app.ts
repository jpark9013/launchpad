/** What this app is called and how it looks from outside it: on a home screen, in a tab, in a link someone sends. */
export const app = {
  name: "__APP_NAME__",
  about: "__APP_DESCRIPTION__",
  /** The icon: a drawing on a colour, the same as the theme's accent. See app/mark.tsx. */
  color: "#176c36",
  onColor: "#ffffff",
  /** What people share here, in their words: a household, a trip, a club. Buttons and invitations use it. */
  group: "list",
  groups: "lists",
  /** For one person on all their devices. There's then nothing to name, no inviting and no list of members. */
  solo: false,
};
