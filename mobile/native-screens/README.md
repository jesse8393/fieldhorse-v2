# Earlier native screens, kept out of the app

These are the screens of the first native build of Fieldhorse. They were
never shipped, covered about a quarter of the web app, and had known gaps
(money totals that differed from the web, reads scoped by creator instead of
company, many pop ups).

The app now shows the full web app in a WebView (`app/index.tsx`) and adds
native push, the share sheet and the system browser around it. These files
stay here, outside `app/`, so the router never loads them. Their copy is
still checked by `lib/copyRules.test.ts`.

They are not type checked (see `tsconfig.json`): they import
`expo-location` and `expo-document-picker`, which the app no longer
installs. To bring a screen back, move it into `app/` and reinstall what it
imports with `npx expo install`.
