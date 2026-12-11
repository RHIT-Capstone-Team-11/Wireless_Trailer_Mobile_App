import { Linking, Text, View } from 'react-native';

import { showMessage } from '@/components/dialogs';
import { Button, Card, FormScreen, ScreenHeader } from '@/components/ui';
import { colors, type } from '@/theme';

// Reports go to the team's GitHub issues. Change this if support moves somewhere else.
const SUPPORT_URL = 'https://github.com/RHIT-Capstone-Team-11/Wireless_Trailer_Mobile_App/issues';

const FAQ = [
  {
    question: 'How do I add a trailer?',
    answer:
      "On Home, tap + Add (or Switch, then Add a trailer, if you already have one) and name the trailer. To link its in-cab module, plug the module into the truck, press the module's pairing button, then scan.",
  },
  {
    question: 'What happens when the trailer moves to another truck?',
    answer:
      'Nothing to change in the app. The in-cab module travels with its trailer: plug it into the new truck and it connects to the trailer lamps on its own.',
  },
  {
    question: 'How do I connect to my trailer?',
    answer: 'With the in-cab module plugged in and powered, stay close to it, then tap Connect on Home. To use a different trailer, tap Switch and pick it.',
  },
  {
    question: "Why can't the app find my trailer?",
    answer:
      "Check that Bluetooth is on, that Wire[Less] is allowed to use it in App settings, and that the in-cab module is plugged in and nearby. A trailer connected to another phone doesn't show up until that phone disconnects. A new phone also needs the button on the in-cab module pressed once.",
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
