// The field's editor: the date and time are entered in the zone of the field's context, which
// the zone resolver reads (Jira doesn't pass the configuration to editors), and submitted as an
// ISO date-time with the offset in force then, so Jira stores the instant whatever the editor's
// own zone.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  DatePicker,
  ErrorMessage,
  Inline,
  Label,
  Stack,
  Text,
  TimePicker,
} from '@forge/react';
import { CustomFieldEdit } from '@forge/react/jira';
import { invoke, view } from '@forge/bridge';
import { PublicResponseError, isRecord, isText } from './shared/response.mjs';
import { readZone, submission, wallClock, zoneName, zoneTitle, type Zone } from './zone';

type State =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; zone: Zone; opened: { date: string; time: string } };

/** What Jira handed the editor: the stored value, and whether it is on the work item view. */
type Host = { stored: unknown; onView: boolean };

const unreadable = "This field's value can't be edited here. The stored value is unchanged.";

/** Jira's refusal of a submitted value, in its own words when they are short plain text. */
const refusal = (error: unknown) =>
  error instanceof Error && isText(error.message, 300) && error.message.trim()
    ? `Jira didn't save the value: ${error.message}`
    : "Jira didn't save the value. Try again.";

function Edit() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [message, setMessage] = useState('');
  const [invalid, setInvalid] = useState(false);
  // A change can reach the app just before a submit that Jira sends from the render before it,
  // so submit reads the latest entry from here, not from its render.
  const latest = useRef({ date: '', time: '' });
  const saving = useRef(false);
  // Known once Jira's context arrives, which can be before the zone does.
  const host = useRef<Host | null>(null);
  useEffect(() => {
    const context = view.getContext().then((value) => {
      const extension: unknown = value.extension;
      host.current = {
        stored: isRecord(extension) ? extension.fieldValue : undefined,
        // 'issue-view' on the work item view; Create says 'issue-create' (measured).
        onView: isRecord(extension) && extension.renderContext === 'issue-view',
      };
      return host.current;
    });
    Promise.all([context, invoke<unknown>('zone')])
      .then(([{ stored }, response]) => {
        const zone = readZone(response);
        const shown = wallClock(stored, zone);
        if (!shown) {
          setState({ kind: 'failed', message: unreadable });
          return;
        }
        latest.current = shown;
        setDate(shown.date);
        setTime(shown.time);
        setState({ kind: 'ready', zone, opened: shown });
      })
      .catch((error: unknown) =>
        setState({
          kind: 'failed',
          message:
            error instanceof PublicResponseError
              ? error.message
              : "The field's timezone couldn't be loaded, so it can't be edited now. The stored value is unchanged.",
        }),
      );
  }, []);

  /**
   * Leaves the field as it was: on the work item view (or before Jira's context is known) the
   * editor closes without a write; in a form (Create, a transition) the stored value goes back
   * exactly as Jira gave it. `refused` shows Jira's refusal of that value where there is room.
   */
  const leave = (refused?: (message: string) => void) => {
    if (saving.current) return;
    saving.current = true;
    const known = host.current;
    // Submitting the same value on the work item view leaves the field's view loading until a
    // reload (measured), so it closes instead.
    const done =
      !known || known.onView
        ? view.close()
        : view.submit(known.stored === undefined || known.stored === '' ? null : known.stored);
    void done
      .catch((error: unknown) => refused?.(refusal(error)))
      .finally(() => {
        saving.current = false;
      });
  };
  // Loading and failed states sit in Jira's inline editor too, so they can be confirmed or
  // cancelled like any field, and either way nothing changes. Its options are the same in every
  // state, in case Jira reads them only when the editor first mounts.
  if (state.kind !== 'ready')
    return (
      <CustomFieldEdit onSubmit={() => leave()} disableSubmitOnEnter>
        {state.kind === 'loading' ? (
          <Text>Loading…</Text>
        ) : (
          <ErrorMessage>{state.message}</ErrorMessage>
        )}
      </CustomFieldEdit>
    );
  const { zone, opened } = state;
  const changeDate = (value: string) => {
    latest.current = { ...latest.current, date: value };
    setDate(value);
  };
  const changeTime = (value: string) => {
    latest.current = { ...latest.current, time: value };
    setTime(value);
  };
  const submit = () => {
    if (saving.current) return;
    const entry = latest.current;
    // Unchanged: nothing to write (an empty field opens with empty pickers, so it stays empty).
    if (entry.date === opened.date && entry.time === opened.time) {
      leave(setMessage);
      return;
    }
    const result = submission(entry.date, entry.time, zone);
    if ('error' in result) {
      setMessage(result.error);
      setInvalid(true);
      return;
    }
    setMessage('');
    setInvalid(false);
    saving.current = true;
    view
      .submit(result.value)
      .catch((error: unknown) => setMessage(refusal(error)))
      .finally(() => {
        saving.current = false;
      });
  };
  const label = `Time (${zoneName(zone)})`;
  return (
    // Enter picks a typed date or time; Jira would otherwise submit before the picker commits it,
    // and the picker drops the text (measured, hosted FTZ-15).
    <CustomFieldEdit onSubmit={submit} disableSubmitOnEnter>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="end" shouldWrap>
          <Stack>
            <Label labelFor="fixed-timezone-date">Date</Label>
            <DatePicker
              id="fixed-timezone-date"
              value={date}
              onChange={changeDate}
              isInvalid={invalid}
              dateFormat="YYYY-MM-DD"
              placeholder="YYYY-MM-DD"
            />
          </Stack>
          <Stack>
            <Label labelFor="fixed-timezone-time">{label}</Label>
            <TimePicker
              id="fixed-timezone-time"
              label={label}
              value={time}
              onChange={changeTime}
              isInvalid={invalid}
              timeIsEditable
              timeFormat="HH:mm"
              placeholder="HH:mm"
            />
          </Stack>
          <Button
            onClick={() => {
              changeDate('');
              changeTime('');
              setMessage('');
              setInvalid(false);
            }}
          >
            Clear date and time
          </Button>
        </Inline>
        <Text size="small">Timezone: {zoneTitle(zone)}</Text>
        {message ? <ErrorMessage>{message}</ErrorMessage> : null}
      </Stack>
    </CustomFieldEdit>
  );
}
ForgeReconciler.render(<Edit />);
