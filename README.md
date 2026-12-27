# 🏏 Krikbuzz Live

**A Real-Time Cricket Match Centre**

[![Live Demo](https://img.shields.io/badge/Live-Demo-brightgreen)](https://krikbuzz-live-aba4.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-22+-green)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-blue)](https://react.dev/)
[![Tests](https://img.shields.io/badge/Tests-17%20Passing-success)](https://github.com/HarshKumarLPU/krikbuzz-live)

Krikbuzz Live is a real-time cricket match platform featuring live scores, ball-by-ball commentary, match predictions, fan interaction, leaderboards, and AI-powered cricket assistance.

🔗 **Live Demo:** https://krikbuzz-live-aba4.onrender.com

📁 **GitHub Repository:** https://github.com/HarshKumarLPU/krikbuzz-live

## ✨ Features

- **Live Cricket Scoreboard:** Real-time match scores and statistics.
- **Ball-by-Ball Commentary:** Follow every delivery with detailed updates.
- **Live Updates:** WebSocket-based real-time communication.
- **Match Predictions:** Predict runs for upcoming overs.
- **Leaderboard:** Compete with other cricket fans.
- **Fan Chat:** Interact with other users during matches.
- **AI Match Assistant:** Ask questions about match statistics and events.
- **AI Commentary:** Automated commentary with grounded responses.
- **Authentication:** User registration, login and role-based access.
- **Admin Match Controls:** Manage and simulate match deliveries.
- **Progressive Web App:** Offline scorecard support.

## 🛠️ Tech Stack

| Category | Technologies |
|---|---|
| Frontend | React.js, Vite |
| Backend | Node.js, Express.js |
| Database | SQLite |
| Real-time Communication | WebSocket |
| AI Integration | Gemini / Groq |
| Authentication | Token-based authentication, scrypt |
| Testing | Node.js Test Runner |
| Deployment | Render |

## 📂 Project Structure

```text
krikbuzz-live/
├── server/
│   ├── index.js
│   ├── app.js
│   ├── auth.js
│   ├── db.js
│   ├── ai.js
│   ├── hub.js
│   ├── scorecard.js
│   └── simulator.js
├── src/
│   ├── App.jsx
│   ├── api.js
│   └── styles.css
├── public/
├── tests/
├── data/
├── index.html
├── package.json
├── vite.config.js
├── ARCHITECTURE.md
└── README.md
```

## 🚀 Getting Started

### Prerequisites

- Node.js 22.13 or later
- npm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/HarshKumarLPU/krikbuzz-live.git
```

### 2. Navigate to the project

```bash
cd krikbuzz-live
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

```bash
cp .env.example .env
```

Configure the required values in `.env`.

### 5. Build the frontend

```bash
npm run build
```

### 6. Start the application

```bash
npm start
```

Open your browser:

```text
http://localhost:3000
```

### Development Mode

```bash
npm run dev
```

Frontend development server:

```text
http://localhost:5173
```

## ⚙️ Environment Variables

| Variable | Description |
|---|---|
| PORT | Application server port |
| DB_PATH | SQLite database location |
| ADMIN_EMAIL | Admin account email |
| ADMIN_PASSWORD | Admin account password |
| ADMIN_SIGNUP_CODE | Optional admin registration code |
| AI_PROVIDER | Gemini, Groq or none |
| AI_API_KEY | Optional AI provider API key |
| AI_MODEL | AI model name |
| REDIS_URL | Optional Redis connection |
| SIM_INTERVAL_MS | Ball simulation interval |
| DISABLE_SIMULATOR | Disable simulator for testing |

**Note:** Never commit `.env` files, passwords or API keys to GitHub.

## 🧪 Testing

Run the automated test suite:

```bash
npm test
```

The project includes 17 automated tests covering:

- Scorecard calculations
- Run rate and extras
- Match predictions
- Authentication and authorization
- WebSocket communication
- Chat moderation
- AI response validation
- Match data and replay functionality

## 🌐 Deployment

The project is deployed using Render.

**Live Application:** https://krikbuzz-live-aba4.onrender.com

Deployment configuration:

| Setting | Value |
|---|---|
| Platform | Render |
| Service Type | Web Service |
| Runtime | Node.js |
| Branch | main |
| Build Command | `npm install --include=dev && npm run build` |
| Start Command | `npm start` |

**Storage Note:** The current free deployment uses ephemeral storage. SQLite data may be lost when the service restarts or is redeployed. Persistent storage requires a suitable hosting plan and disk configuration.

## 🔐 Security

- Password hashing using scrypt.
- Token-based authentication.
- Role-based access control.
- Server-side authorization.
- Environment-based secrets management.
- AI response validation and moderation.

## 📌 Future Improvements

- Persistent database storage.
- External live cricket data integration.
- Enhanced match analytics.
- Improved mobile experience.
- Additional user engagement features.

## 👨‍💻 Author

**Harsh Kumar**

GitHub: [HarshKumarLPU](https://github.com/HarshKumarLPU)

Project: [Krikbuzz Live](https://github.com/HarshKumarLPU/krikbuzz-live)

---

⭐ If you find this project interesting, consider giving it a star!

**Krikbuzz Live — Every Ball. Every Moment. Live.**
