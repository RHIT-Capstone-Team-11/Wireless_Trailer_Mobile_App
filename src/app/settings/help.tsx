import { Linking, Text, View } from 'react-native';

import { DEVICE_NAME } from '@/bluetooth/config';
import { showMessage } from '@/components/dialogs';
import { Button, Card, FormScreen, ScreenHeader } from '@/components/ui';
import { colors, type } from '@/theme';

// Reports go to the team's GitHub issues. Change this if support moves somewhere else.
const SUPPORT_URL = 'https://github.com/RHIT-Capstone-Team-11/Wireless_Trailer_Mobile_App/issues';

const FAQ = [
  {
    question: 'How do I add my truck and trailer?',
    answer: 'On Home, tap + Add. Enter a name, your truck and your trailer, then scan to pair the trailer if it is nearby.',
  },
  {
    question: 'How do I connect to my trailer?',
    answer: 'Power on the trailer and stay close to it, then tap Connect on Home, or tap the paired equipment.',
  },
  {
    question: "Why can't the app find my trailer?",
    answer: `Check that Bluetooth is on, that Wire[Less] is allowed to use it in App settings, and that the trailer is powered on and nearby. The app looks for a device named ${DEVICE_NAME}.`,
  },
  {
    question: 'Who can see my information?',
    answer: 'Only you. Your profile and equipment are stored with your account, and other users cannot see them.',
  },
];

function openSupport() {
  Linking.openURL(SUPPORT_URL).catch(() => showMessage("Couldn't open the page", SUPPORT_URL));
}

export default function HelpAndSupport() {
  return (
    <FormScreen>
      <ScreenHeader eyebrow="Account & settings" title="Help & support" />

      <View style={{ gap: 12 }}>
        {FAQ.map(({ question, answer }) => (
          <Card key={question} style={{ padding: 16 }}>
            <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 6 }}>{question}</Text>
            <Text style={type.caption}>{answer}</Text>
          </Card>
        ))}
      </View>

      <Text style={[type.heading, { marginTop: 32, marginBottom: 8 }]}>Still need help?</Text>
      <Text style={[type.caption, { marginBottom: 14 }]}>Tell the Wire[Less] team what happened.</Text>
      <Button label="Report a problem" icon="external-link" variant="secondary" onPress={openSupport} />
    </FormScreen>
  );
}
