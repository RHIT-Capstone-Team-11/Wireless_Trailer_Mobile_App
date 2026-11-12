import { useState } from 'react';

import { useSession } from '@/auth/session';
import { Button, FormScreen, FormStatus, ScreenHeader, TextField } from '@/components/ui';

export default function PersonalInformation() {
  const { user, updateProfile } = useSession();
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const onSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    const message = await updateProfile({ name, phone });
    setSaving(false);
    if (message) setError(message);
    else setNotice('Saved.');
  };

  return (
    <FormScreen>
      <ScreenHeader eyebrow="Account" title="Personal information" />

      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="Your name"
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        maxLength={80}
      />
      <TextField label="Email" value={user?.email ?? ''} editable={false} />
      <TextField
        label="Phone (optional)"
        value={phone}
        onChangeText={setPhone}
        placeholder="(555) 555-0123"
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        maxLength={20}
      />

      <FormStatus error={error} notice={notice} />
      <Button label="Save" onPress={onSave} busy={saving} style={{ marginTop: 12 }} />
    </FormScreen>
  );
}
