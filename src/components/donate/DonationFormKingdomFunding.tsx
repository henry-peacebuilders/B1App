"use client";

import React, { useState, useRef } from "react";
import { Box, Grid, TextField, CircularProgress, Alert, Button, Dialog, DialogTitle, DialogContent, DialogActions } from "@mui/material";
import { ApiHelper, Locale, UserHelper } from "@churchapps/apphelper";
import { PersonInterface, ChurchInterface, FundInterface, ArrayHelper } from "@churchapps/helpers";
import { loadPayengine } from "payengine";

declare global {
    interface Window {
        pe?: any;
    }
}

interface Props {
    person: PersonInterface | null;
    onDonationSuccess: (message: string) => void;
    church?: ChurchInterface;
}

export const DonationFormKingdomFunding: React.FC<Props> = (props) => {
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState<string>(props.person?.contactInfo?.email || "");
    const [firstName, setFirstName] = useState<string>(props.person?.name?.first || "");
    const [lastName, setLastName] = useState<string>(props.person?.name?.last || "");
    const [amount, setAmount] = useState<string>("");
    const [selectedFund, setSelectedFund] = useState<string>("");
    const [funds, setFunds] = useState<FundInterface[]>([]);
    const [payEngineReady, setPayEngineReady] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [gateway, setGateway] = useState<any>(null);
    const payEngineRef = useRef<any>(null);

    const handleOpen = () => {
        if (!open) {
            loadFundData();
        }
        setOpen(true);
    };

    const handleClose = () => {
        setOpen(false);
        setError(null);
    };

    const loadFundData = async () => {
        try {
            const gatewayData = await ApiHelper.get("/gateways", "GivingApi");
            const gateways = Array.isArray(gatewayData) ? gatewayData : [];
            const kfGateway = gateways.find((g: any) => g.provider?.toLowerCase() === "kingdomfunding");

            if (!kfGateway) {
                setError("Kingdom Funding gateway not found");
                return;
            }

            setGateway(kfGateway);
            initializePayEngine(kfGateway);

            if (props.church?.id) {
                const fundData = await ApiHelper.get(`/funds/churchId/${props.church.id}`, "GivingApi");
                setFunds(Array.isArray(fundData) ? fundData : []);
            } else {
                console.warn("Church ID not available, funds may not load");
            }
        } catch (err) {
            setError("Failed to load donation form");
            console.error("Error loading fund data:", err);
        }
    };

    const initializePayEngine = (gatewayConfig: any) => {
        if (!gatewayConfig.publicKey) {
            console.error("PayEngine publicKey is missing from gateway configuration");
            setError("Payment gateway is not properly configured (missing public key). Please contact support.");
            return;
        }

        loadPayengine({
            publicKey: gatewayConfig.publicKey,
        })
            .then((pe: any) => {
                console.log("PayEngine loaded successfully");
                payEngineRef.current = pe;
                window.pe = pe;
                setPayEngineReady(true);
                setError(null);

                setTimeout(() => {
                    const payEngineElement = document.querySelector("pay-engine") as any;
                    console.log("pay-engine element found:", payEngineElement);
                    if (payEngineElement) {
                        const merchantId = gatewayConfig.merchantId || gatewayConfig.merchant_id;
                        if (merchantId) {
                            payEngineElement.setAttribute("merchant-id", merchantId);
                        } else {
                            console.warn("No merchant ID found in gateway config");
                        }

                        if (typeof payEngineElement.init === 'function') {
                            console.log("Calling init() on pay-engine element");
                            payEngineElement.init();
                        }

                        if (typeof payEngineElement.render === 'function') {
                            console.log("Calling render() on pay-engine element");
                            payEngineElement.render();
                        }

                        if (typeof payEngineElement.connectedCallback === 'function') {
                            console.log("Calling connectedCallback() on pay-engine element");
                            payEngineElement.connectedCallback();
                        }

                        payEngineElement.addEventListener("token", (event: any) => {
                            if (event.detail?.token) {
                                handleTokenReceived(event.detail.token);
                            }
                        });
                    } else {
                        console.error("pay-engine element not found in DOM");
                    }
                }, 500);
            })
            .catch((err: any) => {
                console.error("PayEngine initialization error:", err);
                setError("Failed to initialize payment form. Please refresh and try again.");
            });
    };

    const validateForm = (): string[] => {
        const errors = [];
        if (!firstName) errors.push(Locale.label("person.firstName") + " is required");
        if (!lastName) errors.push(Locale.label("person.lastName") + " is required");
        if (!email) errors.push(Locale.label("person.email") + " is required");
        else if (!email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) errors.push("Invalid email address");
        if (!amount || Number(amount) <= 0) errors.push("Please enter a valid donation amount");
        if (!selectedFund) errors.push("Please select a fund");
        return errors;
    };

    const handleDonate = async () => {
        const validationErrors = validateForm();
        if (validationErrors.length > 0) {
            setError(validationErrors.join("; "));
            return;
        }

        if (!payEngineRef.current) {
            setError("Payment form not ready. Please refresh and try again.");
            return;
        }

        const payEngineElement = document.querySelector("pay-engine") as any;
        if (payEngineElement && payEngineElement.submit) {
            payEngineElement.submit();
        }
    };

    const handleTokenReceived = async (token: string) => {
        const validationErrors = validateForm();
        if (validationErrors.length > 0) {
            setError(validationErrors.join("; "));
            return;
        }

        setIsProcessing(true);
        setError(null);

        try {
            const user = await ApiHelper.post(
                "/users/loadOrCreate",
                { userEmail: email, firstName, lastName },
                "MembershipApi"
            );

            const personData = { churchId: props.church?.id, firstName, lastName, email };
            const person = await ApiHelper.post(
                "/people/loadOrCreate",
                personData,
                "MembershipApi"
            );

            const fund = funds.find((f) => f.id === selectedFund);

            const paymentData = {
                amount: Math.round(Number(amount) * 100),
                token,
                personId: person.id,
                churchId: props.church?.id,
                email,
                name: person.name?.display,
                firstName,
                lastName,
                funds: [{ id: selectedFund, amount: Number(amount), name: fund?.name }],
                provider: "kingdomfunding",
                gatewayId: gateway?.id,
            };

            const churchObj = {
                name: props.church?.name,
                subDomain: props.church?.subDomain,
                churchURL: typeof window !== "undefined" ? window.location.origin : "",
                logo: "",
            };

            const result = await ApiHelper.post(
                "/donate/charge",
                { ...paymentData, church: churchObj },
                "GivingApi"
            );

            setIsProcessing(false);

            if (result?.status === "succeeded" || result?.status === "pending") {
                const message = result.status === "pending"
                    ? "Donation submitted! Your payment is being processed."
                    : "Thank you for your donation!";
                setOpen(false);
                props.onDonationSuccess(message);
            } else if (result?.decline_code) {
                setError(mapDeclineCode(result.decline_code));
            } else if (result?.raw?.message) {
                setError(result.raw.message);
            } else {
                setError("Payment was not successful. Please try again.");
            }
        } catch (err: any) {
            setIsProcessing(false);
            setError(err.message || "An error occurred while processing your donation.");
        }
    };

    const mapDeclineCode = (code: string | number): string => {
        const declineCodes: Record<string | number, string> = {
            600: "Your card was declined. Please try another card.",
            601: "Your card has been blocked. Please contact your bank.",
            602: "This transaction type is not permitted on your card.",
            603: "This transaction has been flagged as suspicious. Please try again or contact your bank.",
            700: "Your card was declined. Please try another card.",
            701: "Insufficient funds. Please check your account balance.",
            702: "This card has been reported as lost. Please use another card.",
            703: "This card has been reported as stolen. Please use another card.",
        };
        return declineCodes[code] || "Payment was declined. Please try another payment method.";
    };

    return (
        <>
            <Button variant="contained" color="primary" onClick={handleOpen} fullWidth sx={{ mb: 2 }}>
                MAKE A DONATION
            </Button>

            <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
                <DialogTitle>Make a Donation</DialogTitle>
                <DialogContent sx={{ pt: 2 }}>
                    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

                    <Grid container spacing={2}>
                        <Grid size={{ xs: 12 }}>
                            <TextField
                                fullWidth
                                label="Email"
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                disabled={isProcessing}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                                fullWidth
                                label="First Name"
                                value={firstName}
                                onChange={(e) => setFirstName(e.target.value)}
                                disabled={isProcessing}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                                fullWidth
                                label="Last Name"
                                value={lastName}
                                onChange={(e) => setLastName(e.target.value)}
                                disabled={isProcessing}
                            />
                        </Grid>
                        <Grid size={{ xs: 12 }}>
                            <TextField
                                fullWidth
                                select
                                label="Fund"
                                value={selectedFund}
                                onChange={(e) => setSelectedFund(e.target.value)}
                                disabled={isProcessing}
                                SelectProps={{
                                    native: true,
                                }}
                            >
                                <option value="">Select a fund</option>
                                {funds.map((fund) => (
                                    <option key={fund.id} value={fund.id}>
                                        {fund.name}
                                    </option>
                                ))}
                            </TextField>
                        </Grid>
                        <Grid size={{ xs: 12 }}>
                            <TextField
                                fullWidth
                                label="Donation Amount"
                                type="number"
                                inputProps={{ step: "0.01", min: "0" }}
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                disabled={isProcessing}
                            />
                        </Grid>
                        <Grid size={{ xs: 12 }}>
                            {payEngineReady ? (
                                <Box sx={{ backgroundColor: "white", border: "1px solid #ccc", borderRadius: 1, p: 1 }}>
                                    {React.createElement("pay-engine" as any, {
                                        type: "payment",
                                        "hide-email": true,
                                        "hide-name": true,
                                        "hide-amount": true,
                                        ...(gateway?.merchantId && { "merchant-id": gateway.merchantId }),
                                        ...(gateway?.merchant_id && { "merchant-id": gateway.merchant_id }),
                                    })}
                                </Box>
                            ) : (
                                <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", p: 3 }}>
                                    <CircularProgress size={24} />
                                    <span style={{ marginLeft: 10 }}>Loading payment form...</span>
                                </Box>
                            )}
                        </Grid>
                    </Grid>
                </DialogContent>
                <DialogActions>
                    <Button onClick={handleClose} disabled={isProcessing}>
                        Cancel
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    );
};
