# IntelliInterview ML Microservice (`ml-service`)

## Overview
A lightweight Python FastAPI microservice that runs a scikit-learn `RandomForestRegressor` model to predict candidate evaluation ratings and confidence intervals from extracted linguistic and vector space metrics.

---

## 💻 Hardware & Resource Allocation
- **RAM**: 512 MB (Optimal footprint: ~180MB at runtime)
- **vCPU**: 0.5 cores
- **Disk**: ~250 MB for container image and scikit-learn model artifact (`model/random_forest_model.joblib`)

---

## 🚀 Running Locally
```bash
cd ml-service
python -m venv venv
# Windows:
.\venv\Scripts\activate
# Linux/macOS:
source venv/bin/activate

pip install -r requirements.txt
python train.py
uvicorn main:app --reload --port 8000
```

---

## 🐳 Building and Running with Docker
```bash
docker build -t intelliinterview-ml-service .
docker run -d -p 8000:8000 --name ml-service intelliinterview-ml-service
```

---

## 📡 API Endpoints
- **`GET /health`**: Returns service status and whether the pre-trained model is loaded.
- **`POST /predict`**:
  ```json
  {
    "cosine_similarity": 0.84,
    "checkpoint_coverage": 0.75,
    "filler_word_ratio": 2.1,
    "vocabulary_richness": 68.0,
    "speech_pace": 8.0
  }
  ```
  Returns:
  ```json
  {
    "predicted_score": 8.12,
    "confidence_interval": [7.65, 8.59],
    "model_version": "random_forest_v1",
    "status": "success"
  }
  ```
