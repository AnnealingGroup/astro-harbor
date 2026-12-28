"""Hidden Bayesian trust score engine (never exposed via public APIs)."""

from __future__ import annotations


class HiddenTrustEngine:
    """Beta-distributed latent reliability T_u = alpha / (alpha + beta) in (0, 1)."""

    @staticmethod
    def score(alpha: float, beta: float) -> float:
        total = max(alpha + beta, 1e-6)
        return round(float(alpha / total), 4)

    @staticmethod
    def on_gate_a_result(alpha: float, beta: float, reward: float, passed: bool) -> tuple[float, float]:
        if passed:
            return alpha + 1.5 * reward, beta
        return alpha, beta + 0.5

    @staticmethod
    def on_tracescore_flag(alpha: float, beta: float, severity: str = "medium") -> tuple[float, float]:
        penalty = 3.0 if severity == "high" else 1.0
        return alpha, beta + penalty

    @staticmethod
    def on_cross_repro_agreement(alpha: float, beta: float, agreed: bool) -> tuple[float, float]:
        if agreed:
            return alpha + 1.0, beta
        return alpha, beta + 0.8

    @staticmethod
    def on_peer_challenge_outcome(
        submitter_alpha: float,
        submitter_beta: float,
        challenger_alpha: float,
        challenger_beta: float,
        upheld: bool,
    ) -> tuple[tuple[float, float], tuple[float, float]]:
        if upheld:
            # Submitter made a false claim; challenger proved valid falsification
            return (submitter_alpha, submitter_beta + 2.5), (challenger_alpha + 1.5, challenger_beta)
        # Frivolous challenge failed
        return (submitter_alpha + 0.3, submitter_beta), (challenger_alpha, challenger_beta + 1.2)
