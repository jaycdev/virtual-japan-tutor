//! A fixed-size ring of mono samples: the last 30 seconds of what the PC played.
//!
//! The memory is allocated once, so recording never allocates: [`Ring::push`] copies into it.

/// The newest `capacity` samples pushed, oldest first when read back.
#[derive(Debug)]
pub struct Ring {
    buf: Vec<f32>,
    /// Where the next sample goes.
    head: usize,
    /// How many samples are held, up to the capacity.
    len: usize,
}

impl Ring {
    pub fn new(capacity: usize) -> Self {
        assert!(capacity > 0, "a ring needs room for at least one sample");
        Self {
            buf: vec![0.0; capacity],
            head: 0,
            len: 0,
        }
    }

    #[cfg(test)]
    pub fn capacity(&self) -> usize {
        self.buf.len()
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.len
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Forgets everything held. The memory stays.
    pub fn clear(&mut self) {
        self.head = 0;
        self.len = 0;
    }

    /// Appends samples, dropping the oldest ones when the ring is full.
    pub fn push(&mut self, samples: &[f32]) {
        let capacity = self.buf.len();
        // More than the ring holds: only the newest `capacity` of them can survive.
        let samples = &samples[samples.len().saturating_sub(capacity)..];
        let first = samples.len().min(capacity - self.head);
        self.buf[self.head..self.head + first].copy_from_slice(&samples[..first]);
        let rest = samples.len() - first;
        self.buf[..rest].copy_from_slice(&samples[first..]);
        self.head = (self.head + samples.len()) % capacity;
        self.len = (self.len + samples.len()).min(capacity);
    }

    /// Appends `count` samples of silence, for the time nothing was played.
    pub fn push_silence(&mut self, count: usize) {
        let capacity = self.buf.len();
        // Saturated by silence: what was held is all older than the window.
        if count >= capacity {
            self.buf.fill(0.0);
            self.head = 0;
            self.len = capacity;
            return;
        }
        let mut left = count;
        while left > 0 {
            let run = left.min(capacity - self.head);
            self.buf[self.head..self.head + run].fill(0.0);
            self.head = (self.head + run) % capacity;
            left -= run;
        }
        self.len = (self.len + count).min(capacity);
    }

    /// A copy of what is held, oldest sample first.
    pub fn snapshot(&self) -> Vec<f32> {
        let capacity = self.buf.len();
        let start = (self.head + capacity - self.len) % capacity;
        let mut out = Vec::with_capacity(self.len);
        let first = self.len.min(capacity - start);
        out.extend_from_slice(&self.buf[start..start + first]);
        out.extend_from_slice(&self.buf[..self.len - first]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ramp(from: usize, to: usize) -> Vec<f32> {
        (from..to).map(|n| n as f32).collect()
    }

    #[test]
    fn it_starts_empty() {
        let ring = Ring::new(8);
        assert!(ring.is_empty());
        assert_eq!(ring.snapshot(), Vec::<f32>::new());
        assert_eq!(ring.capacity(), 8);
    }

    #[test]
    fn it_returns_what_was_pushed_in_order() {
        let mut ring = Ring::new(8);
        ring.push(&ramp(0, 3));
        ring.push(&ramp(3, 5));
        assert_eq!(ring.snapshot(), ramp(0, 5));
        assert_eq!(ring.len(), 5);
    }

    #[test]
    fn it_keeps_only_the_newest_samples_when_full() {
        let mut ring = Ring::new(8);
        ring.push(&ramp(0, 6));
        ring.push(&ramp(6, 12)); // wraps
        assert_eq!(ring.snapshot(), ramp(4, 12));
        assert_eq!(ring.len(), 8);
    }

    #[test]
    fn a_push_larger_than_the_ring_keeps_its_tail() {
        let mut ring = Ring::new(4);
        ring.push(&ramp(0, 3));
        ring.push(&ramp(10, 30));
        assert_eq!(ring.snapshot(), ramp(26, 30));
    }

    #[test]
    fn it_wraps_many_times_without_losing_order() {
        let mut ring = Ring::new(7);
        let mut next = 0;
        for chunk in [3, 5, 2, 7, 1, 6, 4] {
            ring.push(&ramp(next, next + chunk));
            next += chunk;
        }
        assert_eq!(ring.snapshot(), ramp(next - 7, next));
    }

    #[test]
    fn silence_goes_in_like_samples() {
        let mut ring = Ring::new(6);
        ring.push(&[1.0, 2.0, 3.0, 4.0]);
        ring.push_silence(3);
        assert_eq!(ring.snapshot(), vec![2.0, 3.0, 4.0, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn silence_longer_than_the_ring_empties_the_audio() {
        let mut ring = Ring::new(4);
        ring.push(&[1.0, 2.0]);
        ring.push_silence(100);
        assert_eq!(ring.snapshot(), vec![0.0; 4]);
        ring.push(&[9.0]);
        assert_eq!(ring.snapshot(), vec![0.0, 0.0, 0.0, 9.0]);
    }

    #[test]
    fn clear_forgets_everything_and_the_ring_is_reusable() {
        let mut ring = Ring::new(4);
        ring.push(&ramp(0, 10));
        ring.clear();
        assert!(ring.is_empty());
        ring.push(&[5.0, 6.0]);
        assert_eq!(ring.snapshot(), vec![5.0, 6.0]);
    }
}
