# DataGym

**Daily data practice for Data Analyst students.** [Open the live app](https://ilaygal.github.io/datagym/)

DataGym gives each student a short, personalized practice session every day, built around what they still don't know.

## Features

- **Placement check** (about 15 minutes) that maps what the student already knows and builds a learning path.
- **Daily practice**: about 15 questions a day, weighted toward the student's weakest topics.
- **Weekly check** to measure progress.
- **Mistake review**: a "fix my mistakes" queue for questions answered wrong.
- **Streaks and progress view** per topic.
- **Instructor view** for following the class.
- **Bilingual interface** (English and Hebrew), works on phones and installs as an app (PWA).

## Content

289 questions across 48 topics in four modules: Statistics, SQL, Python, and pandas + Matplotlib. Each topic has a short explanation card.

## How it is built

Plain HTML, CSS and JavaScript, no build step. Progress syncs to a Google Apps Script backend; without one, the app runs in demo mode and keeps data in the browser.

Built through AI-assisted development (Claude Code).
