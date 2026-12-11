"""
Train Random Forest Candidate Evaluation Model on Synthetic Ground-Truth Data
Outputs: model/random_forest_model.joblib
"""

import os
import numpy as np
from sklearn.ensemble import RandomForestRegressor
import joblib

def generate_synthetic_data(num_samples: int = 2500, random_seed: int = 42):
    np.random.seed(random_seed)
    
    # Feature 1: Semantic Cosine Similarity (0.0 to 1.0)
    cosine_sim = np.random.beta(a=5, b=2, size=num_samples)
    
    # Feature 2: Checkpoint Coverage Ratio (0.0 to 1.0)
    checkpoint_cov = np.random.beta(a=4, b=2, size=num_samples)
    
    # Feature 3: Filler Word Ratio (0.0% to 15.0%)
    filler_ratio = np.random.gamma(shape=2.0, scale=1.5, size=num_samples)
    filler_ratio = np.clip(filler_ratio, 0.0, 15.0)
    
    # Feature 4: Vocabulary Richness / Type-Token Ratio (30.0% to 90.0%)
    vocab_richness = np.random.normal(loc=65.0, scale=10.0, size=num_samples)
    vocab_richness = np.clip(vocab_richness, 30.0, 90.0)
    
    # Feature 5: Speech Pace Score (1 to 10)
    speech_pace = np.random.choice([6, 7, 8, 9, 10, 5, 4], size=num_samples, p=[0.25, 0.3, 0.2, 0.1, 0.05, 0.05, 0.05])
    
    # Feature matrix X: [cosine_sim, checkpoint_cov, filler_ratio, vocab_richness, speech_pace]
    X = np.column_stack([cosine_sim, checkpoint_cov, filler_ratio, vocab_richness, speech_pace])
    
    # Target score y (1.0 to 10.0) with slight Gaussian noise
    # Heavy weights on cosine similarity & checkpoint coverage, minor deduction for high filler ratio
    base_score = (
        (cosine_sim * 4.5) +
        (checkpoint_cov * 3.0) +
        (vocab_richness / 100.0 * 1.5) +
        (speech_pace / 10.0 * 1.0) -
        (filler_ratio / 15.0 * 1.0)
    )
    noise = np.random.normal(0, 0.25, size=num_samples)
    y = np.clip(base_score + noise, 1.0, 10.0)
    
    return X, y

def train_and_save_model(output_path: str = "model/random_forest_model.joblib"):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    
    print("[ML Service] Generating 2,500 synthetic candidate interview evaluations...")
    X, y = generate_synthetic_data()
    
    print("[ML Service] Training RandomForestRegressor (n_estimators=100, max_depth=12)...")
    rf = RandomForestRegressor(
        n_estimators=100,
        max_depth=12,
        min_samples_split=4,
        random_state=42,
        n_jobs=-1
    )
    rf.fit(X, y)
    
    joblib.dump(rf, output_path)
    print(f"[ML Service] Random Forest model successfully saved to {output_path}")

if __name__ == "__main__":
    train_and_save_model()
