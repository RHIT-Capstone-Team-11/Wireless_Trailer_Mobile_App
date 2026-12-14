import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';

import { getRememberedEmail, getRememberMe } from '@/auth/rememberMe';
import { useSession } from '@/auth/session';
import { Wordmark } from '@/components/Wordmark';
import { colors, radius, type } from '@/theme';

export default function SignIn() {
  const { signIn, signUp } = useSession();
  const [isSignUp, setIsSignUp] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState(getRememberedEmail);
  const [remember, setRemember] = useState(getRememberMe);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async () => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    if (isSignUp) {
      const result = await signUp(name, email, password, remember);
      setError(result.error);
      if (result.confirmEmail) {
        setIsSignUp(false);
        setPassword('');
        setNotice('Check your email to confirm your account, then sign in.');
      }
    } else {
      setError(await signIn(email, password, remember));
    }
    setSubmitting(false);
  };

  const switchMode = () => {
    setIsSignUp((current) => !current);
    setError(null);
    setNotice(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <Text style={type.eyebrow}>Wireless trailer system</Text>
            <Wordmark size={40} style={{ marginTop: 6 }} />
            <Text style={[type.caption, { marginTop: 10, fontSize: 15 }]}>
              {isSignUp ? 'Create an account' : 'Sign in'} to connect and monitor your trailers.
            </Text>
          </View>

          {isSignUp && (
            <>
              <Text style={styles.label}>Name</Text>
              <TextInput
                style={[styles.input, { marginBottom: 16 }]}
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                returnKeyType="next"
              />
            </>
          )}

          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="next"
          />

          <Text style={[styles.label, { marginTop: 16 }]}>Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={[styles.input, { flex: 1, borderWidth: 0 }]}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor={colors.textMuted}
              secureTextEntry={!showPassword}
              autoComplete={isSignUp ? 'new-password' : 'password'}
              textContentType={isSignUp ? 'newPassword' : 'password'}
              returnKeyType="go"
              onSubmitEditing={onSubmit}
            />
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              hitSlop={8}
              style={{ paddingHorizontal: 14 }}>
              <Feather name={showPassword ? 'eye-off' : 'eye'} size={18} color={colors.textMuted} />
            </Pressable>
          </View>

          <Pressable
            onPress={() => setRemember((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: remember }}
            accessibilityLabel="Remember me"
            accessibilityHint="Stay signed in after closing the app"
            hitSlop={8}
            style={styles.rememberRow}>
            <View style={[styles.checkbox, remember && styles.checkboxOn]}>
              {remember && <Feather name="check" size={14} color={colors.surface} />}
            </View>
            <Text style={styles.rememberText}>Remember me</Text>
          </Pressable>

          {error && <Text style={styles.error}>{error}</Text>}
          {notice && <Text style={styles.notice}>{notice}</Text>}

          <Pressable
            onPress={onSubmit}
            disabled={submitting}
            style={({ pressed }) => [styles.button, (pressed || submitting) && { opacity: 0.85 }]}>
            {submitting ? (
              <ActivityIndicator color={colors.ink} />
            ) : (
              <Text style={styles.buttonText}>{isSignUp ? 'Create account' : 'Sign in'}</Text>
            )}
          </Pressable>

          <Pressable onPress={switchMode} disabled={submitting} hitSlop={8} style={styles.switchMode}>
            <Text style={styles.switchModeText}>
              {isSignUp ? 'Already have an account? Sign in' : 'New here? Create an account'}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  hero: { marginBottom: 36 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 8 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.text,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
  },
  rememberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16, alignSelf: 'flex-start' },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  rememberText: { fontSize: 14, fontWeight: '600', color: colors.text },
  error: { color: colors.danger, marginTop: 14, fontSize: 13 },
  notice: { color: colors.text, marginTop: 14, fontSize: 13 },
  switchMode: { marginTop: 18, alignItems: 'center' },
  switchModeText: { fontSize: 14, fontWeight: '600', color: colors.text },
  button: {
    marginTop: 28,
    backgroundColor: colors.amber,
    borderRadius: radius.sm,
    paddingVertical: 16,
    alignItems: 'center',
  },
  buttonText: { fontSize: 16, fontWeight: '700', color: colors.ink },
});
