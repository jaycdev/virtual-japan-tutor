//! The recorder: keeps the ring filled from a loopback stream, and keeps it filled through
//! everything that can go wrong with a sound device.
//!
//! [`Engine`] is the logic, one [`Engine::tick`] at a time, over a [`Backend`] (the sound
//! card: `win.rs`) and a clock, so the cases are tested with a fake of both. [`run`] is the
//! loop a thread runs.
//!
//! - The loopback stream gives nothing while nothing plays. The ring is a timeline, so every
//!   wait that ends with no sound is written to it as silence.
//! - A device that fails, vanishes, or stops being the default is closed and opened again,
//!   without the Learner doing anything. While there is none the state is `NoDevice`.
//! - Pausing closes the stream and empties the ring.

use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use super::resample::Resampler;
use super::ring::Ring;
use super::voice::SAMPLE_RATE;
use super::{AudioStatus, DeviceChoice};

/// How long one read waits for sound before the wait is written down as silence. It is also
/// how soon a pause, a device change or a stop is noticed while reading.
const READ_TIMEOUT: Duration = Duration::from_millis(100);
/// How long to wait before looking again for a device that could not be opened.
const RETRY_NO_DEVICE: Duration = Duration::from_secs(2);
/// How long to wait before reopening a device that failed while it was being read.
const RETRY_AFTER_LOSS: Duration = Duration::from_millis(500);
/// How often a stream that follows the default device checks that it still does.
const DEFAULT_CHECK: Duration = Duration::from_secs(2);
/// How long a paused recorder sleeps; a change wakes it sooner.
const PAUSED_SLEEP: Duration = Duration::from_secs(1);

/// The device could not be opened.
#[derive(Debug)]
pub struct OpenError(pub String);

/// The stream stopped working, usually because its device went away.
#[derive(Debug)]
pub struct StreamError(pub String);

/// An open loopback stream.
pub trait Stream {
    /// The sample rate the stream's audio comes in at.
    fn sample_rate(&self) -> u32;
    /// A stable id of the device being recorded, to compare with the default's.
    fn device_id(&self) -> &str;
    /// Waits up to `timeout` for sound. Appends what came, as mono samples at
    /// [`Stream::sample_rate`], to `out` and returns whether anything did. It must wait: a
    /// stream that has nothing returns after `timeout`, not at once.
    fn read(&mut self, timeout: Duration, out: &mut Vec<f32>) -> Result<bool, StreamError>;
}

/// The sound card.
pub trait Backend {
    /// Opens a loopback stream on the default output device, or on the one chosen.
    fn open(&mut self, choice: &DeviceChoice) -> Result<Box<dyn Stream>, OpenError>;
    /// The id of the current default output device.
    fn default_device_id(&mut self) -> Option<String>;
}

/// Everything the recorder and the rest of the app share.
pub struct Shared {
    pub ring: Mutex<Ring>,
    control: Mutex<Control>,
    wake: Condvar,
}

struct Control {
    paused: bool,
    device: DeviceChoice,
    status: AudioStatus,
    stop: bool,
    /// Counts up for each change, so a sleeper can tell one happened while it was awake.
    generation: u64,
}

/// What the recorder is asked to do, read at one moment.
struct Wanted {
    paused: bool,
    device: DeviceChoice,
    stop: bool,
    generation: u64,
}

impl Shared {
    pub fn new(ring: Ring, device: DeviceChoice) -> Self {
        Self {
            ring: Mutex::new(ring),
            control: Mutex::new(Control {
                paused: false,
                device,
                status: AudioStatus::NoDevice,
                stop: false,
                generation: 0,
            }),
            wake: Condvar::new(),
        }
    }

    fn change(&self, edit: impl FnOnce(&mut Control)) {
        let mut control = self.control.lock().unwrap();
        edit(&mut control);
        control.generation += 1;
        self.wake.notify_all();
    }

    pub fn set_paused(&self, paused: bool) {
        self.change(|c| {
            c.paused = paused;
            // Until the recorder has looked for a device again there is nothing to report.
            if !paused && c.status == AudioStatus::Paused {
                c.status = AudioStatus::NoDevice;
            }
        });
    }

    pub fn set_device(&self, device: DeviceChoice) {
        self.change(|c| c.device = device);
    }

    pub fn stop(&self) {
        self.change(|c| c.stop = true);
    }

    pub fn is_paused(&self) -> bool {
        self.control.lock().unwrap().paused
    }

    /// What the buffer is doing now: paused if asked to be, else what the recorder reports.
    pub fn status(&self) -> AudioStatus {
        let control = self.control.lock().unwrap();
        if control.paused {
            AudioStatus::Paused
        } else {
            control.status
        }
    }

    fn wanted(&self) -> Wanted {
        let control = self.control.lock().unwrap();
        Wanted {
            paused: control.paused,
            device: control.device.clone(),
            stop: control.stop,
            generation: control.generation,
        }
    }

    /// Records the recorder's state. Returns whether it changed.
    fn report(&self, status: AudioStatus) -> bool {
        let mut control = self.control.lock().unwrap();
        let changed = control.status != status;
        control.status = status;
        changed
    }

    /// Sleeps up to `limit`, or until something changes after `seen`.
    fn sleep(&self, limit: Duration, seen: u64) {
        let control = self.control.lock().unwrap();
        let _ = self
            .wake
            .wait_timeout_while(control, limit, |c| c.generation == seen && !c.stop);
    }
}

/// What to do after a tick.
#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    /// Tick again at once; the tick itself waited.
    Now,
    /// Nothing to do for this long, unless something changes.
    After(Duration),
}

struct Open {
    stream: Box<dyn Stream>,
    choice: DeviceChoice,
    resampler: Resampler,
    /// Sound as the stream gave it, and after conversion. Kept to reuse their memory.
    raw: Vec<f32>,
    converted: Vec<f32>,
    last_default_check: Duration,
}

pub struct Engine<B: Backend> {
    shared: Arc<Shared>,
    backend: B,
    /// Time since an arbitrary start, which only has to be steady.
    clock: Box<dyn Fn() -> Duration>,
    on_status: Box<dyn Fn(AudioStatus)>,
    open: Option<Open>,
    /// Do not try to open a device before this.
    retry_at: Duration,
    /// The last reason given for having no device, so a device that stays away is said once.
    last_problem: Option<String>,
    /// Up to when the ring is a record of what the PC played, silence or not.
    recorded_until: Duration,
    seen_generation: u64,
}

impl<B: Backend> Engine<B> {
    pub fn new(
        backend: B,
        shared: Arc<Shared>,
        clock: Box<dyn Fn() -> Duration>,
        on_status: Box<dyn Fn(AudioStatus)>,
    ) -> Self {
        let now = clock();
        Self {
            shared,
            backend,
            clock,
            on_status,
            open: None,
            retry_at: Duration::ZERO,
            last_problem: None,
            recorded_until: now,
            seen_generation: 0,
        }
    }

    fn report(&self, status: AudioStatus) {
        if self.shared.report(status) {
            (self.on_status)(status);
        }
    }

    /// Notes why there is no device, to the log, when the reason is new.
    fn note_problem(&mut self, problem: String) {
        if self.last_problem.as_ref() != Some(&problem) {
            eprintln!("audio buffer: {problem}");
            self.last_problem = Some(problem);
        }
    }

    /// Writes the time since `recorded_until` into the ring as silence.
    fn record_silence_until(&mut self, now: Duration) {
        let gap = now.saturating_sub(self.recorded_until);
        let samples = (gap.as_secs_f64() * f64::from(SAMPLE_RATE)).round() as usize;
        if samples > 0 {
            self.shared.ring.lock().unwrap().push_silence(samples);
        }
        self.recorded_until = self.recorded_until.max(now);
    }

    /// One step: apply what is asked of the recorder, and read once.
    pub fn tick(&mut self) -> Next {
        let now = (self.clock)();
        let wanted = self.shared.wanted();
        self.seen_generation = wanted.generation;

        if wanted.paused {
            self.open = None;
            self.shared.ring.lock().unwrap().clear();
            // Nothing is recorded while paused, and the ring starts afresh on resuming.
            self.recorded_until = now;
            self.report(AudioStatus::Paused);
            return Next::After(PAUSED_SLEEP);
        }

        if self
            .open
            .as_ref()
            .is_some_and(|o| o.choice != wanted.device)
        {
            self.open = None;
            self.retry_at = Duration::ZERO;
        }

        if self.open.is_none() {
            if now < self.retry_at {
                return Next::After(self.retry_at - now);
            }
            match self.backend.open(&wanted.device) {
                Ok(stream) => {
                    let resampler = Resampler::new(stream.sample_rate(), SAMPLE_RATE);
                    self.open = Some(Open {
                        stream,
                        choice: wanted.device,
                        resampler,
                        raw: Vec::new(),
                        converted: Vec::new(),
                        last_default_check: now,
                    });
                    self.last_problem = None;
                    // The time with no device was a time of no sound as far as the ring knows.
                    self.record_silence_until(now);
                    self.report(AudioStatus::Recording);
                }
                Err(OpenError(problem)) => {
                    self.note_problem(problem);
                    self.report(AudioStatus::NoDevice);
                    self.retry_at = now + RETRY_NO_DEVICE;
                    return Next::After(RETRY_NO_DEVICE);
                }
            }
        }

        // A stream follows the default output only by being reopened when it changes.
        let open = self.open.as_mut().expect("opened above");
        if open.choice == DeviceChoice::Default && now - open.last_default_check >= DEFAULT_CHECK {
            open.last_default_check = now;
            let default = self.backend.default_device_id();
            if default.as_deref() != Some(open.stream.device_id()) {
                self.open = None;
                self.retry_at = Duration::ZERO;
                return Next::Now;
            }
        }

        let open = self.open.as_mut().expect("still open");
        open.raw.clear();
        match open.stream.read(READ_TIMEOUT, &mut open.raw) {
            Ok(true) => {
                open.converted.clear();
                open.resampler.process(&open.raw, &mut open.converted);
                self.shared.ring.lock().unwrap().push(&open.converted);
                self.recorded_until = (self.clock)();
            }
            Ok(false) => {
                let after = (self.clock)();
                self.record_silence_until(after);
            }
            Err(StreamError(problem)) => {
                self.open = None;
                self.note_problem(problem);
                self.report(AudioStatus::NoDevice);
                self.retry_at = (self.clock)() + RETRY_AFTER_LOSS;
                return Next::After(RETRY_AFTER_LOSS);
            }
        }
        Next::Now
    }
}

/// The recorder thread's loop: ticks until asked to stop, sleeping when a tick says to.
pub fn run<B: Backend>(mut engine: Engine<B>) {
    let shared = engine.shared.clone();
    while !shared.wanted().stop {
        if let Next::After(wait) = engine.tick() {
            shared.sleep(wait, engine.seen_generation);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;
    use std::rc::Rc;

    const RATE: usize = SAMPLE_RATE as usize;

    /// One thing a fake stream does when read.
    enum Step {
        /// Sound arrives: this many 48 kHz-equivalent seconds of a constant level.
        Sound(f32),
        /// Nothing plays: the read waits out its timeout.
        Idle,
        /// The device is gone.
        Lost,
    }

    #[derive(Default)]
    struct World {
        /// The default output device's id, or none when there is no output device.
        default: Option<String>,
        /// Ids of devices that exist, for choosing one by id.
        devices: Vec<String>,
        /// What the next reads do; `Idle` once it is empty.
        steps: VecDeque<Step>,
        rate: u32,
        opened: Vec<(DeviceChoice, String)>,
    }

    struct FakeBackend {
        world: Rc<RefCell<World>>,
        clock: Rc<Cell<Duration>>,
    }

    struct FakeStream {
        id: String,
        world: Rc<RefCell<World>>,
        clock: Rc<Cell<Duration>>,
    }

    impl Backend for FakeBackend {
        fn open(&mut self, choice: &DeviceChoice) -> Result<Box<dyn Stream>, OpenError> {
            let mut world = self.world.borrow_mut();
            let id = match choice {
                DeviceChoice::Default => world.default.clone(),
                DeviceChoice::Device(id) => world.devices.contains(id).then(|| id.clone()),
            }
            .ok_or_else(|| OpenError("no such device".into()))?;
            world.opened.push((choice.clone(), id.clone()));
            Ok(Box::new(FakeStream {
                id,
                world: self.world.clone(),
                clock: self.clock.clone(),
            }))
        }

        fn default_device_id(&mut self) -> Option<String> {
            self.world.borrow().default.clone()
        }
    }

    impl Stream for FakeStream {
        fn sample_rate(&self) -> u32 {
            self.world.borrow().rate
        }

        fn device_id(&self) -> &str {
            &self.id
        }

        fn read(&mut self, timeout: Duration, out: &mut Vec<f32>) -> Result<bool, StreamError> {
            let step = self
                .world
                .borrow_mut()
                .steps
                .pop_front()
                .unwrap_or(Step::Idle);
            match step {
                Step::Sound(seconds) => {
                    let rate = self.world.borrow().rate;
                    out.extend(std::iter::repeat_n(0.25, (seconds * rate as f32) as usize));
                    self.clock
                        .set(self.clock.get() + Duration::from_secs_f32(seconds));
                    Ok(true)
                }
                Step::Idle => {
                    self.clock.set(self.clock.get() + timeout);
                    Ok(false)
                }
                Step::Lost => Err(StreamError("device invalidated".into())),
            }
        }
    }

    struct Rig {
        engine: Engine<FakeBackend>,
        shared: Arc<Shared>,
        world: Rc<RefCell<World>>,
        clock: Rc<Cell<Duration>>,
        statuses: Rc<RefCell<Vec<AudioStatus>>>,
    }

    fn rig(default: Option<&str>) -> Rig {
        let world = Rc::new(RefCell::new(World {
            default: default.map(str::to_string),
            devices: vec!["speakers".into(), "headset".into()],
            rate: 48_000,
            ..World::default()
        }));
        let clock = Rc::new(Cell::new(Duration::from_secs(100)));
        let shared = Arc::new(Shared::new(Ring::new(RATE * 30), DeviceChoice::Default));
        let statuses = Rc::new(RefCell::new(Vec::new()));
        let engine = Engine::new(
            FakeBackend {
                world: world.clone(),
                clock: clock.clone(),
            },
            shared.clone(),
            Box::new({
                let clock = clock.clone();
                move || clock.get()
            }),
            Box::new({
                let statuses = statuses.clone();
                move |s| statuses.borrow_mut().push(s)
            }),
        );
        Rig {
            engine,
            shared,
            world,
            clock,
            statuses,
        }
    }

    impl Rig {
        fn recorded(&self) -> Vec<f32> {
            self.shared.ring.lock().unwrap().snapshot()
        }

        fn script(&self, steps: impl IntoIterator<Item = Step>) {
            self.world.borrow_mut().steps.extend(steps);
        }
    }

    #[test]
    fn it_opens_the_default_device_and_records_what_plays() {
        let mut rig = rig(Some("speakers"));
        rig.script([Step::Sound(0.5)]);
        assert_eq!(rig.engine.tick(), Next::Now);
        assert_eq!(rig.shared.status(), AudioStatus::Recording);
        assert_eq!(rig.recorded().len(), RATE / 2);
        assert!(rig.recorded().iter().all(|s| (*s - 0.25).abs() < 1e-6));
        assert_eq!(
            rig.world.borrow().opened,
            vec![(DeviceChoice::Default, "speakers".to_string())]
        );
        assert_eq!(*rig.statuses.borrow(), vec![AudioStatus::Recording]);
    }

    #[test]
    fn sound_at_another_rate_is_converted_to_48_khz() {
        let mut rig = rig(Some("speakers"));
        rig.world.borrow_mut().rate = 44_100;
        rig.script([Step::Sound(1.0), Step::Sound(1.0)]);
        rig.engine.tick();
        rig.engine.tick();
        let len = rig.recorded().len() as i64;
        assert!((len - 2 * RATE as i64).abs() < 100, "{len} samples");
    }

    #[test]
    fn a_wait_with_no_sound_is_written_as_silence() {
        let mut rig = rig(Some("speakers"));
        rig.script([Step::Sound(0.1), Step::Idle, Step::Idle, Step::Idle]);
        for _ in 0..4 {
            rig.engine.tick();
        }
        let recorded = rig.recorded();
        // 0.1 s of sound, then three waits of 100 ms.
        assert_eq!(recorded.len(), RATE / 10 + 3 * RATE / 10);
        assert!(recorded[RATE / 10..].iter().all(|s| *s == 0.0));
    }

    #[test]
    fn with_no_device_it_reports_so_and_tries_again_later() {
        let mut rig = rig(None);
        assert_eq!(rig.engine.tick(), Next::After(RETRY_NO_DEVICE));
        assert_eq!(rig.shared.status(), AudioStatus::NoDevice);
        // Not before the wait is over, even if a device appears.
        rig.world.borrow_mut().default = Some("speakers".into());
        rig.clock.set(rig.clock.get() + Duration::from_secs(1));
        assert!(matches!(rig.engine.tick(), Next::After(_)));
        assert_eq!(rig.shared.status(), AudioStatus::NoDevice);
        rig.clock
            .set(rig.clock.get() + Duration::from_millis(1_100));
        assert_eq!(rig.engine.tick(), Next::Now);
        assert_eq!(rig.shared.status(), AudioStatus::Recording);
        assert_eq!(
            *rig.statuses.borrow(),
            vec![AudioStatus::Recording],
            "NoDevice was the state to begin with, so it is not announced"
        );
    }

    #[test]
    fn a_device_that_fails_is_reopened_and_the_outage_is_silence() {
        let mut rig = rig(Some("speakers"));
        rig.script([Step::Sound(1.0), Step::Lost]);
        rig.engine.tick();
        assert_eq!(rig.engine.tick(), Next::After(RETRY_AFTER_LOSS));
        assert_eq!(rig.shared.status(), AudioStatus::NoDevice);

        rig.clock.set(rig.clock.get() + Duration::from_secs(2));
        rig.script([Step::Sound(0.5)]);
        rig.engine.tick();
        assert_eq!(rig.shared.status(), AudioStatus::Recording);
        assert_eq!(rig.world.borrow().opened.len(), 2);
        // 1 s of sound, 2 s of nothing while it was away, 0.5 s of sound.
        let recorded = rig.recorded();
        assert_eq!(recorded.len(), RATE + 2 * RATE + RATE / 2);
        assert!(recorded[RATE..3 * RATE].iter().all(|s| *s == 0.0));
        assert_eq!(
            *rig.statuses.borrow(),
            vec![
                AudioStatus::Recording,
                AudioStatus::NoDevice,
                AudioStatus::Recording
            ]
        );
    }

    #[test]
    fn it_follows_the_default_device_when_it_changes() {
        let mut rig = rig(Some("speakers"));
        rig.engine.tick();
        rig.world.borrow_mut().default = Some("headset".into());
        // Not noticed at once: the default is only looked at every couple of seconds.
        rig.clock.set(rig.clock.get() + DEFAULT_CHECK);
        assert_eq!(rig.engine.tick(), Next::Now);
        rig.engine.tick();
        assert_eq!(
            rig.world.borrow().opened,
            vec![
                (DeviceChoice::Default, "speakers".to_string()),
                (DeviceChoice::Default, "headset".to_string())
            ]
        );
    }

    #[test]
    fn it_does_not_reopen_while_the_default_stays_the_same() {
        let mut rig = rig(Some("speakers"));
        for _ in 0..100 {
            rig.engine.tick();
        }
        assert_eq!(rig.world.borrow().opened.len(), 1);
    }

    #[test]
    fn the_default_going_away_leaves_no_device() {
        let mut rig = rig(Some("speakers"));
        rig.engine.tick();
        rig.world.borrow_mut().default = None;
        rig.clock.set(rig.clock.get() + DEFAULT_CHECK);
        rig.engine.tick();
        rig.engine.tick();
        assert_eq!(rig.shared.status(), AudioStatus::NoDevice);
    }

    #[test]
    fn a_chosen_device_is_used_and_does_not_follow_the_default() {
        let mut rig = rig(Some("speakers"));
        rig.shared
            .set_device(DeviceChoice::Device("headset".into()));
        rig.engine.tick();
        rig.world.borrow_mut().default = Some("speakers-2".into());
        rig.clock.set(rig.clock.get() + Duration::from_secs(10));
        rig.engine.tick();
        assert_eq!(
            rig.world.borrow().opened,
            vec![(
                DeviceChoice::Device("headset".into()),
                "headset".to_string()
            )]
        );
    }

    #[test]
    fn a_chosen_device_that_is_missing_is_no_device_not_the_default() {
        let mut rig = rig(Some("speakers"));
        rig.shared
            .set_device(DeviceChoice::Device("unplugged".into()));
        rig.engine.tick();
        assert_eq!(rig.shared.status(), AudioStatus::NoDevice);
        assert!(rig.world.borrow().opened.is_empty());
    }

    #[test]
    fn changing_the_device_in_the_settings_reopens_at_once() {
        let mut rig = rig(Some("speakers"));
        rig.engine.tick();
        rig.shared
            .set_device(DeviceChoice::Device("headset".into()));
        rig.engine.tick();
        assert_eq!(
            rig.world.borrow().opened.last(),
            Some(&(
                DeviceChoice::Device("headset".into()),
                "headset".to_string()
            ))
        );
        rig.shared.set_device(DeviceChoice::Default);
        rig.engine.tick();
        assert_eq!(
            rig.world.borrow().opened.last(),
            Some(&(DeviceChoice::Default, "speakers".to_string()))
        );
    }

    #[test]
    fn pausing_closes_the_stream_and_empties_the_ring() {
        let mut rig = rig(Some("speakers"));
        rig.script([Step::Sound(1.0)]);
        rig.engine.tick();
        assert_eq!(rig.recorded().len(), RATE);

        rig.shared.set_paused(true);
        assert_eq!(rig.shared.status(), AudioStatus::Paused);
        assert!(matches!(rig.engine.tick(), Next::After(_)));
        assert!(rig.recorded().is_empty());
        // Time passing while paused records nothing.
        rig.clock.set(rig.clock.get() + Duration::from_secs(60));
        rig.engine.tick();
        assert!(rig.recorded().is_empty());
        assert_eq!(rig.world.borrow().opened.len(), 1);
    }

    #[test]
    fn resuming_reopens_and_starts_a_fresh_buffer() {
        let mut rig = rig(Some("speakers"));
        rig.script([Step::Sound(1.0)]);
        rig.engine.tick();
        rig.shared.set_paused(true);
        rig.engine.tick();
        rig.clock.set(rig.clock.get() + Duration::from_secs(60));
        rig.engine.tick();

        rig.shared.set_paused(false);
        rig.script([Step::Sound(0.5)]);
        rig.engine.tick();
        assert_eq!(rig.shared.status(), AudioStatus::Recording);
        assert_eq!(rig.world.borrow().opened.len(), 2);
        assert_eq!(
            rig.recorded().len(),
            RATE / 2,
            "only what played since resuming"
        );
    }

    #[test]
    fn the_ring_never_holds_more_than_thirty_seconds() {
        let mut rig = rig(Some("speakers"));
        for _ in 0..40 {
            rig.script([Step::Sound(1.0)]);
            rig.engine.tick();
        }
        assert_eq!(rig.recorded().len(), 30 * RATE);
    }

    #[test]
    fn a_sleeper_wakes_when_something_changes() {
        let shared = Arc::new(Shared::new(Ring::new(100), DeviceChoice::Default));
        let seen = shared.wanted().generation;
        let waiter = {
            let shared = shared.clone();
            std::thread::spawn(move || {
                let started = std::time::Instant::now();
                shared.sleep(Duration::from_secs(10), seen);
                started.elapsed()
            })
        };
        std::thread::sleep(Duration::from_millis(50));
        shared.set_paused(true);
        assert!(waiter.join().unwrap() < Duration::from_secs(5));
    }

    #[test]
    fn a_change_made_before_sleeping_is_not_slept_through() {
        let shared = Shared::new(Ring::new(100), DeviceChoice::Default);
        let seen = shared.wanted().generation;
        shared.set_paused(true);
        let started = std::time::Instant::now();
        shared.sleep(Duration::from_secs(10), seen);
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
