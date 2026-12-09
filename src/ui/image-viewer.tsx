import { Image, Modal, Pressable, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from './i18n.ts'
import { type as typeScale } from './tokens.ts'

export function ImageViewer({ uri, label, onClose }: { uri: string; label: string; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  return <Modal animationType="fade" transparent onRequestClose={onClose} statusBarTranslucent>
    <Pressable onPress={onClose} accessible={false} style={styles.viewer}>
      <Image source={{ uri }} style={styles.image} resizeMode="contain" accessibilityLabel={label} />
      <Pressable accessibilityRole="button" onPress={onClose} style={[styles.close, { top: insets.top + 10 }]}>
        <Text style={[typeScale.settingsRow, { color: '#fff' }]}>{t('Done')}</Text>
      </Pressable>
    </Pressable>
  </Modal>
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' },
  image: { width: '100%', height: '82%' },
  close: { position: 'absolute', right: 16, paddingHorizontal: 12, paddingVertical: 6 },
})
