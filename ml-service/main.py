"""
FastAPI Microservice for Machine Learning Inference & Health Monitoring
"""

import os
from contextlib import asynccontextmanager
from typing import List, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import joblib
import numpy as np

MODEL_PATH = os.environ.get("MODEL_PATH", "model/random_forest_model.joblib")
model = None

@asynccontextmanager
async def lifespan(app: FastAPI):
    global model
    if os.path.exists(MODEL_PATH):
        try:
            model = joblib.load(MODEL_PATH)
            print(f"[ML Service] Loaded Random Forest model from {MODEL_PATH}")
        except Exception as e:
            print(f"[ML Service Error] Could not load model: {e}")
    else:
        print(f"[ML Service Warning] Model file not found at {MODEL_PATH}. Training on-the-fly...")
        try:
            from train import train_and_save_model
            train_and_save_model(MODEL_PATH)
            model = joblib.load(MODEL_PATH)
        except Exception as train_err:
            print(f"[ML Service Error] On-the-fly training failed: {train_err}")
    yield

app = FastAPI(
    title="IntelliInterview ML Service",
    description="Random Forest Scoring Microservice for Candidate Competency Predictions",
    version="1.0.0",
    lifespan=lifespan
)

class EvaluationFeatures(BaseModel):
    cosine_similarity: float = Field(..., ge=0.0, le=1.0, description="Vector cosine similarity against rubrics")
    checkpoint_coverage: float = Field(..., ge=0.0, le=1.0, description="Ratio of expected checkpoints covered")
    filler_word_ratio: float = Field(..., ge=0.0, le=50.0, description="Percentage of filler words in candidate speech")
    vocabulary_richness: float = Field(..., ge=0.0, le=100.0, description="Type-token lexical richness ratio")
    speech_pace: float = Field(..., ge=1.0, le=10.0, description="Speech pace score (1-10)")

class PredictionResponse(BaseModel):
    predicted_score: float
    confidence_interval: List[float]
    model_version: str = "random_forest_v1"
    status: str = "success"

@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "ml-service",
        "model_loaded": model is not None,
        "version": "1.0.0"
    }

@app.post("/predict", response_model=PredictionResponse)
def predict_score(features: EvaluationFeatures):
    if model is None:
        raise HTTPException(status_code=503, detail="ML model is not loaded.")

    x = np.array([[
        features.cosine_similarity,
        features.checkpoint_coverage,
        features.filler_word_ratio,
        features.vocabulary_richness,
        features.speech_pace
    ]])

    pred = float(model.predict(x)[0])
    clamped_score = round(max(1.0, min(10.0, pred)), 2)

    # Compute variance across trees for confidence interval
    tree_preds = [tree.predict(x)[0] for tree in model.estimators_]
    std_err = float(np.std(tree_preds))
    lower_bound = round(max(1.0, clamped_score - 1.96 * std_err), 2)
    upper_bound = round(min(10.0, clamped_score + 1.96 * std_err), 2)

    return PredictionResponse(
        predicted_score=clamped_score,
        confidence_interval=[lower_bound, upper_bound]
    )

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
