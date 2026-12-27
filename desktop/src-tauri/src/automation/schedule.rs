use chrono::{Datelike, Local, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};

fn default_persona() -> String {
    "general".into()
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Spec {
    pub name: String,
    pub kind: String,
    pub content: String,
    #[serde(default = "default_persona")]
    pub persona: String,
    pub schedule: String,
    pub minutes: i64,
    pub time: String,
    pub weekday: u32,
    pub catch_up: bool,
    pub notify: String,
}

impl Spec {
    pub fn builtin(topic: &str) -> Self {
        Self {
            name: if topic == "skills" {
                "技能目录冲突检查"
            } else {
                "CLI 更新记录检查"
            }
            .into(),
            kind: "cli".into(),
            content: topic.into(),
            persona: default_persona(),
            schedule: "interval".into(),
            minutes: 15,
            time: "09:00".into(),
            weekday: 1,
            catch_up: true,
            notify: "issues".into(),
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.name.trim().is_empty() || self.name.chars().count() > 60 {
            return Err("名称需要 1 到 60 个字符".into());
        }
        let valid = match self.kind.as_str() {
            "reminder" => !self.content.trim().is_empty() && self.content.chars().count() <= 2000,
            "cli" => matches!(self.content.as_str(), "runtime" | "skills" | "updates"),
            "ai" => !self.content.trim().is_empty() && self.content.chars().count() <= 12000,
            _ => false,
        };
        if !valid {
            return Err("请检查自动化类型、查询项和任务内容".into());
        }
        if !matches!(
            self.notify.as_str(),
            "always" | "change" | "failure" | "issues"
        ) || (self.kind == "reminder" && self.notify != "always")
            || (self.notify == "issues" && !(self.kind == "cli" && self.content != "runtime"))
        {
            return Err("通知条件不可用".into());
        }
        if !matches!(
            self.schedule.as_str(),
            "once" | "interval" | "daily" | "workdays" | "weekly"
        ) || (self.schedule == "once" && self.kind == "cli")
            || !(1..=10080).contains(&self.minutes)
            || !(1..=7).contains(&self.weekday)
            || self.time.len() != 5
            || NaiveTime::parse_from_str(&self.time, "%H:%M").is_err()
        {
            return Err("请检查执行周期、时间和星期".into());
        }
        Ok(())
    }

    // Local wall-clock schedules skip nonexistent times and fire only once on clock rollback.
    pub fn next(&self, now: i64) -> i64 {
        if self.schedule == "once" {
            return now;
        }
        if self.schedule == "interval" {
            return now + self.minutes * 60;
        }
        let time = NaiveTime::parse_from_str(&self.time, "%H:%M").expect("validated time");
        let mut date = Local.timestamp_opt(now, 0).unwrap().date_naive();
        loop {
            let day = date.weekday().number_from_monday();
            let allowed = match self.schedule.as_str() {
                "workdays" => day <= 5,
                "weekly" => day == self.weekday,
                _ => true,
            };
            if allowed {
                if let Some(t) = date.and_time(time).and_local_timezone(Local).earliest() {
                    if t.timestamp() > now {
                        return t.timestamp();
                    }
                }
            }
            date = date.succ_opt().unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn calendar() {
        let mut s = Spec::builtin("skills");
        let at = |day, hour| {
            Local
                .with_ymd_and_hms(2026, 1, day, hour, 0, 0)
                .unwrap()
                .timestamp()
        };
        assert_eq!(s.next(at(2, 9)), at(2, 9) + 900);
        s.schedule = "daily".into();
        assert_eq!(s.next(at(2, 8)), at(2, 9));
        assert_eq!(s.next(at(2, 9)), at(3, 9));
        s.schedule = "workdays".into();
        assert_eq!(s.next(at(2, 10)), at(5, 9));
        s.schedule = "weekly".into();
        s.weekday = 5;
        assert_eq!(s.next(at(2, 9)), at(9, 9));
    }
    #[test]
    fn rejects_unsafe_specs() {
        let mut s = Spec::builtin("skills");
        s.minutes = 0;
        assert!(s.validate().is_err());
        s.minutes = 15;
        s.time = "25:01".into();
        assert!(s.validate().is_err());
        s.time = "09:00".into();
        s.content = "system update --yes".into();
        assert!(s.validate().is_err());
    }
}
