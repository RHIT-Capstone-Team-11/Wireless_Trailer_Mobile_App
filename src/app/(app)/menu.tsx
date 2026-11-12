import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { initials, useSession } from '@/auth/session';
import { confirmAction, showMessage } from '@/components/dialogs';
import { Button, Card, IconTile, type IconName } from '@/components/ui';
import { colors, radius, type } from '@/theme';

type MenuItem = { label: string; detail?: string; icon: IconName; href: Href };

const PROFILE: MenuItem = {
  label: 'Personal information',
  detail: 'Name, email, phone',
  icon: 'user',
  href: '/settings/profile',
};

const ITEMS: MenuItem[] = [
  { label: 'App settings', detail: 'Preferences and permissions', icon: 'settings', href: '/settings/preferences' },
  { label: 'Privacy & security', icon: 'shield', href: '/settings/security' },
  { label: 'Help & support', icon: 'help-circle', href: '/settings/help' },
];

export default function Menu() {
  const { user, signOut, updateProfile } = useSession();
  const savedNotifications = user?.notificationsEnabled ?? true;
  const [notifications, setNotifications] = useState(savedNotifications);

  // Follows the saved value when it changes, such as after an update from another device.
  useEffect(() => setNotifications(savedNotifications), [savedNotifications]);

  const toggleNotifications = async (value: boolean) => {
    setNotifications(value);
    const error = await updateProfile({ notificationsEnabled: value });
    if (error) {
      setNotifications(!value);
      showMessage("Couldn't save your notification setting", error);
    }
  };

  const logOut = async () => {
    const error = await signOut();
    if (error) showMessage("Couldn't log out", error);
  };

  const confirmSignOut = () => confirmAction('Log out', 'Log out of Wire[Less]?', 'Log out', logOut);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={type.eyebrow}>Account & settings</Text>
        <Text style={[type.title, { marginTop: 4, marginBottom: 20 }]}>Menu</Text>

        <Pressable
          onPress={() => router.push(PROFILE.href)}
          accessibilityRole="button"
          accessibilityLabel="Edit personal information"
          style={({ pressed }) => [styles.profile, pressed && { opacity: 0.9 }]}>
          <View style={styles.profileAvatar}>
            <Text style={styles.profileInitials}>{initials(user?.name ?? '')}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.profileName}>{user?.name}</Text>
            <Text style={styles.profileEmail} numberOfLines={1}>
              {user?.email}
            </Text>
          </View>
          <View style={styles.profileChevron}>
            <Feather name="chevron-right" size={18} color={colors.textOnInk} />
          </View>
        </Pressable>

        <Card style={{ marginTop: 20, overflow: 'hidden' }}>
          <Row item={PROFILE} />
          <View style={styles.row}>
            <IconTile name="bell" />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>Notifications</Text>
              <Text style={type.caption}>Alerts and updates</Text>
            </View>
            <Switch
              value={notifications}
              onValueChange={toggleNotifications}
              accessibilityLabel="Notifications"
              trackColor={{ true: colors.ink, false: colors.border }}
              thumbColor={colors.surface}
            />
          </View>
          {ITEMS.map((item) => (
            <Row key={item.label} item={item} />
          ))}
        </Card>

        <Button label="Log out" variant="danger" onPress={confirmSignOut} style={{ marginTop: 20 }} />

        <Text style={styles.version}>Wire[Less] app · Version {Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ item }: { item: MenuItem }) {
  return (
    <Pressable
      onPress={() => router.push(item.href)}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.background }]}>
      <IconTile name={item.icon} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{item.label}</Text>
        {item.detail && <Text style={type.caption}>{item.detail}</Text>}
      </View>
      <Feather name="chevron-right" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 32 },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.ink,
    borderRadius: radius.md,
    padding: 16,
  },
  profileAvatar: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: colors.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileInitials: { fontWeight: '800', fontSize: 16, color: colors.ink },
  profileName: { color: colors.textOnInk, fontWeight: '700', fontSize: 18 },
  profileEmail: { color: colors.textOnInkMuted, fontSize: 13, marginTop: 2 },
  profileChevron: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3A4853',
    backgroundColor: colors.inkSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  version: { textAlign: 'center', marginTop: 20, fontSize: 12, color: colors.textMuted },
});
