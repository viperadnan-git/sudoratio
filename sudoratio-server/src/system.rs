//! CPU / memory / disk usage, measured against container limits when present.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

/// CPU % is a delta between samples, so concurrent clients must share one.
const SAMPLE_TTL: Duration = Duration::from_secs(1);

#[derive(Clone, Debug, Serialize)]
pub struct SystemUsage {
    pub cpu: CpuUsage,
    pub memory: MemoryUsage,
    /// Filesystem holding the config dir; `None` if it cannot be read.
    pub disk: Option<DiskUsage>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CpuUsage {
    /// 0-100, relative to `cores`.
    pub percent: f64,
    pub cores: f64,
    /// `true`: usage is this process against its limit. `false`: host-wide.
    pub limited: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct MemoryUsage {
    pub used: u64,
    pub total: u64,
    /// `true`: usage is the container against its limit. `false`: host-wide.
    pub limited: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct DiskUsage {
    pub used: u64,
    pub total: u64,
}

pub struct SystemMonitor {
    data_dir: PathBuf,
    sampler: Mutex<Sampler>,
}

struct Sampler {
    sys: System,
    last: Option<(Instant, SystemUsage)>,
}

impl SystemMonitor {
    pub fn new(data_dir: PathBuf) -> Result<Self, sysinfo::Error> {
        let mut sys = System::new()?;
        refresh(&mut sys);
        Ok(Self {
            data_dir,
            sampler: Mutex::new(Sampler { sys, last: None }),
        })
    }

    /// Blocking: reads `/proc`, `/sys` and calls `statvfs`.
    pub fn usage(&self) -> SystemUsage {
        let mut s = self.sampler.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((at, usage)) = &s.last {
            if at.elapsed() < SAMPLE_TTL {
                return usage.clone();
            }
        }
        refresh(&mut s.sys);
        let usage = SystemUsage {
            cpu: cpu_usage(&s.sys),
            memory: memory_usage(&s.sys),
            disk: disk_usage(&self.data_dir),
        };
        s.last = Some((Instant::now(), usage.clone()));
        usage
    }
}

fn own_pid() -> Pid {
    Pid::from_u32(std::process::id())
}

fn refresh(sys: &mut System) {
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[own_pid()]),
        false,
        ProcessRefreshKind::nothing().with_cpu(),
    );
}

fn cpu_usage(sys: &System) -> CpuUsage {
    let host = sys.cpus().len().max(1) as f64;
    let schedulable = std::thread::available_parallelism().map_or(host, |n| n.get() as f64);
    let quota = std::fs::read_to_string("/sys/fs/cgroup/cpu.max")
        .ok()
        .and_then(|s| parse_cpu_max(&s));
    let cores = effective_cores(quota, schedulable);
    let limited = cores < host;
    let percent = if limited {
        let own = sys.process(own_pid()).map_or(0.0, |p| p.cpu_usage());
        f64::from(own) / cores
    } else {
        f64::from(sys.global_cpu_usage())
    };
    CpuUsage {
        percent: percent.clamp(0.0, 100.0),
        cores,
        limited,
    }
}

/// `"<quota> <period>"` in µs → cores; `None` for `"max <period>"`.
fn parse_cpu_max(s: &str) -> Option<f64> {
    let (quota, period) = s.trim().split_once(' ')?;
    let (quota, period): (f64, f64) = (quota.parse().ok()?, period.parse().ok()?);
    (quota > 0.0 && period > 0.0).then(|| quota / period)
}

/// `schedulable` also covers cpusets and cgroup v1, but floors fractional quotas (min 1), so the
/// exact quota wins unless a cpuset is tighter.
fn effective_cores(quota: Option<f64>, schedulable: f64) -> f64 {
    quota
        .filter(|q| *q < schedulable + 1.0)
        .unwrap_or(schedulable)
}

fn memory_usage(sys: &System) -> MemoryUsage {
    match sys.cgroup_limits() {
        // `rss`, not `total - free`: the latter counts reclaimable page cache as used.
        Some(l) => MemoryUsage {
            used: l.rss,
            total: l.total_memory,
            limited: true,
        },
        None => MemoryUsage {
            used: sys.used_memory(),
            total: sys.total_memory(),
            limited: false,
        },
    }
}

// Not `sysinfo::Disks`: it skips NFS/CIFS/tmpfs mounts and would report the parent filesystem.
#[cfg(unix)]
fn disk_usage(path: &Path) -> Option<DiskUsage> {
    let st = rustix::fs::statvfs(path).ok()?;
    let total = st.f_blocks.saturating_mul(st.f_frsize);
    let available = st.f_bavail.saturating_mul(st.f_frsize);
    Some(DiskUsage {
        used: total.saturating_sub(available),
        total,
    })
}

#[cfg(not(unix))]
fn disk_usage(_: &Path) -> Option<DiskUsage> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_max_parsing() {
        assert_eq!(parse_cpu_max("150000 100000\n"), Some(1.5));
        assert_eq!(parse_cpu_max("max 100000\n"), None);
        assert_eq!(parse_cpu_max("100000 0"), None);
        assert_eq!(parse_cpu_max(""), None);
    }

    #[test]
    fn tightest_cpu_limit_wins() {
        assert_eq!(effective_cores(None, 8.0), 8.0);
        assert_eq!(effective_cores(Some(1.5), 1.0), 1.5);
        assert_eq!(effective_cores(Some(0.5), 1.0), 0.5);
        // `--cpus=4 --cpuset-cpus=0,1`
        assert_eq!(effective_cores(Some(4.0), 2.0), 2.0);
    }

    #[test]
    fn usage_is_sane() {
        let usage = SystemMonitor::new(std::env::temp_dir()).unwrap().usage();
        assert!((0.0..=100.0).contains(&usage.cpu.percent));
        assert!(usage.cpu.cores > 0.0);
        assert!(usage.memory.used > 0 && usage.memory.used <= usage.memory.total);
        #[cfg(unix)]
        assert!(usage.disk.is_some_and(|d| d.total > 0 && d.used <= d.total));
    }
}
