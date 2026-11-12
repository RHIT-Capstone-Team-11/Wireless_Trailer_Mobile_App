import { useState } from 'react';
import { Text } from 'react-native';

import { useSession } from '@/auth/session';
import { confirmAction, showMessage } from '@/components/dialogs';
import { Button, Card, FormScreen, FormStatus, ScreenHeader, TextField } from '@/components/ui';
import { type } from '@/theme';

export default function PrivacyAndSecurity() {
  const { changePassword, signOutEverywhere, deleteAccount } = useSession();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changing, setChanging] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const onChangePassword = async () => {
    setPasswordError(null);
    setPasswordNotice(null);
    if (newPassword !== confirmPassword) {
      setPasswordError("The new passwords don't match.");
      return;
    }
    setChanging(true);
    const message = await changePassword(currentPassword, newPassword);
    setChanging(false);
    if (message) {
      setPasswordError(message);
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordNotice('Password changed.');
  };

  const onSignOutEverywhere = () =>
    confirmAction(
      'Log out everywhere',
      'Log out of Wire[Less] on every phone and browser, including this one?',
      'Log out everywhere',
      async () => {
        setSigningOut(true);
        const message = await signOutEverywhere();
        setSigningOut(false);
        if (message) showMessage("Couldn't log out", message);
      },
    );

  const onDeleteAccount = () =>
    confirmAction(
      'Delete account',
      'Permanently delete your account and all of your saved equipment? This cannot be undone.',
      'Delete account',
      async () => {
        setDeleting(true);
        const message = await deleteAccount();
        setDeleting(false);
        if (message) showMessage("Couldn't delete your account", message);
      },
    );

  return (
    <FormScreen>
      <ScreenHeader eyebrow="Account" title="Privacy & security" />

      <Text style={[type.heading, { marginBottom: 12 }]}>Change password</Text>
      <TextField
        label="Current password"
        value={currentPassword}
        onChangeText={setCurrentPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
      />
      <TextField
        label="New password"
        value={newPassword}
        onChangeText={setNewPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <TextField
        label="Confirm new password"
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <FormStatus error={passwordError} notice={passwordNotice} />
      <Button label="Change password" onPress={onChangePassword} busy={changing} />

      <Text style={[type.heading, { marginTop: 32, marginBottom: 8 }]}>Your data</Text>
      <Card style={{ padding: 16, marginBottom: 16 }}>
        <Text style={type.caption}>
          Your name, phone number and equipment are stored with your account and are only visible to you.
        </Text>
      </Card>
      <Button label="Log out on all devices" variant="secondary" onPress={onSignOutEverywhere} busy={signingOut} />
      <Button
        label="Delete account"
        variant="danger"
        onPress={onDeleteAccount}
        busy={deleting}
        style={{ marginTop: 12 }}
      />
    </FormScreen>
  );
}
