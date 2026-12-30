// Inputs for the shared needs-consent contract (tests/consent.test.mjs): what reaches each host
// request. The editor's zone checks, as the user, that they can browse the work item; the field
// context's configuration is then read as the app.
export const context = {
  extension: { fieldId: 'customfield_10500', issue: { id: '10042' } },
};
export const resolvers = {
  zone: {
    answers: [{ body: { permissions: { BROWSE_PROJECTS: { havePermission: true } } } }],
  },
};
