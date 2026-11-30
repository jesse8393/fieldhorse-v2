// mobile/lib/nativePush.ts
//
// Push for the phone app. The page asks for it (Settings, Notifications);
// the app asks the person, then Apple or Google through Expo for this
// phone's push token, and hands the token back to the page, which
// registers it for the signed in person (fh_claim_native_push_token). The
// server sends through Expo's push service (netlify/functions/lib/push.js).

import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'

export type PushStatus =
  | { type: 'push:status'; status: 'granted'; token: string; platform: 'ios' | 'android' }
  | { type: 'push:status'; status: 'denied' | 'unavailable' }

// A notification that arrives while the app is open still shows as a banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

function projectId(): string | undefined {
  const fromConfig = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  return fromConfig || Constants.easConfig?.projectId || undefined
}

/** Asks the person, then fetches this phone's push token. */
export async function registerForPush(): Promise<PushStatus> {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : null
  // Simulators cannot receive push, and the token needs the EAS project id
  // that `eas init` writes into app.json.
  if (!platform || !Device.isDevice || !projectId()) return { type: 'push:status', status: 'unavailable' }
  try {
    if (platform === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Fieldhorse alerts',
        importance: Notifications.AndroidImportance.HIGH,
      })
    }
    const current = await Notifications.getPermissionsAsync()
    let granted = current.granted
    if (!granted && current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted
    if (!granted) return { type: 'push:status', status: 'denied' }
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() })
    return { type: 'push:status', status: 'granted', token: data, platform }
  } catch {
    return { type: 'push:status', status: 'unavailable' }
  }
}
