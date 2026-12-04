import React, { useState } from 'react';
import RhythmRoot from './RhythmRoot';
import GlassCard from './GlassCard';
import Button from './Button';
import Banner from './Banner';
import Chip from './Chip';
import ListCard, { ListRow } from './ListCard';
import Field from './Field';
import Toggle from './Toggle';
import Checkbox from './Checkbox';
import SegmentedControl from './SegmentedControl';
import Stepper from './Stepper';
import Sheet from './Sheet';
import Icon, { ICON_NAMES } from './Icon';
import { setLanguage } from '../i18n';

const FLOW = [{ value: 'light', label: 'Light' }, { value: 'moderate', label: 'Moderate' }, { value: 'heavy', label: 'Heavy' }];
const SYMPTOMS = ['Cramps', 'Bloating', 'Headache', 'Fatigue'];

function Pane({ theme }) {
  const [password, setPassword] = useState('secret123');
  const [on, setOn] = useState(true);
  const [agree, setAgree] = useState(false);
  const [flow, setFlow] = useState('moderate');
  const [sleep, setSleep] = useState(7);
  const [picked, setPicked] = useState(['Cramps']);
  const [sheet, setSheet] = useState(false);
  const toggle = s => setPicked(p => (p.includes(s) ? p.filter(x => x !== s) : [...p, s]));
  return (
    <RhythmRoot theme={theme} className="rh-gallery-pane">
      <p className="rh-gallery-label">{theme}</p>
      <h1 className="rh-h1">Your period is likely early next week.</h1>
      <p className="rh-lead">Day 25 · Mon 7 to Thu 10 Dec</p>
      <div className="rh-gallery-rowx">
        <Button onClick={() => setLanguage('en')} variant="text">English</Button>
        <Button onClick={() => setLanguage('hi')} variant="text">हिन्दी</Button>
      </div>
      <div className="rh-gallery-rowx">
        <Button icon="plus">Log period</Button>
        <Button variant="secondary">Add details</Button>
        <Button variant="danger">Delete forever</Button>
        <Button variant="text">Skip</Button>
        <Button disabled>Continue</Button>
      </div>
      <Banner icon="offline" title="You are offline">Changes are saved on this phone and sync when you are back.</Banner>
      <Banner tone="warn" title="Could not create a new insight">Nothing was lost. Try again.</Banner>
      <GlassCard pad>
        <h2 className="rh-h2">Glass card</h2>
        <p className="rh-fine">Translucent fill, light edge, soft shadow. No blur.</p>
      </GlassCard>
      <ListCard>
        <ListRow label="Health profile" value="Add" chevron onClick={() => {}} />
        <ListRow label="Reminders" sub="2 days before, at 9:00 am" value="2 on" chevron onClick={() => {}} />
        <ListRow label="Gentle motion and vibration" end={<Toggle checked={on} onChange={setOn} label="Gentle motion and vibration" />} />
      </ListCard>
      <div className="rh-gallery-rowx">
        {SYMPTOMS.map(s => <Chip key={s} selected={picked.includes(s)} onClick={() => toggle(s)}>{s}</Chip>)}
      </div>
      <Field label="Password" type="password" value={password} onChange={setPassword} hint="Use at least 8 characters" />
      <Field label="Confirm password" value="" onChange={() => {}} error="Passwords do not match" />
      <Checkbox checked={agree} onChange={setAgree}>I am 18 years of age or older.</Checkbox>
      <SegmentedControl label="Usual flow" options={FLOW} value={flow} onChange={setFlow} />
      <Stepper label="Sleep" value={sleep} onChange={setSleep} min={0} max={14} format={v => `${v} h`} />
      <div className="rh-gallery-rowx">
        {ICON_NAMES.map(name => <Icon key={name} name={name} />)}
      </div>
      <Button variant="secondary" onClick={() => setSheet(true)}>Open sheet</Button>
      {sheet && (
        <Sheet title="When did your period start?" subtitle="Fri 4 Dec" onClose={() => setSheet(false)} footer={<><Button variant="secondary" onClick={() => setSheet(false)}>Cancel</Button><Button onClick={() => setSheet(false)}>Save</Button></>}>
          <p className="rh-lead">Add the end date, pain and symptoms whenever you like.</p>
        </Sheet>
      )}
    </RhythmRoot>
  );
}

// Development only (see AppRouter.js): every Rhythm component in both themes, to compare with the mockups in
// docs/superpowers/design/rhythm/. Later redesign PRs add their components here.
export default function Gallery() {
  return (
    <div className="rh-gallery" data-i18n-ignore>
      <Pane theme="light" />
      <Pane theme="dark" />
    </div>
  );
}
