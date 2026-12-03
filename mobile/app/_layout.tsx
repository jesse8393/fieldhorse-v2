// mobile/app/_layout.tsx
//
// The app is one screen: the web app in a WebView (app/index.tsx). The
// splash screen stays up until the page says its first real screen has
// painted.
import { Slot } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { SafeAreaProvider } from 'react-native-safe-area-context'

void SplashScreen.preventAutoHideAsync().catch(() => {})

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Slot />
    </SafeAreaProvider>
  )
}
