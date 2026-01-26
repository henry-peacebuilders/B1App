"use client";

import React, { forwardRef, useImperativeHandle, useEffect, ReactNode } from "react";
import { Box, Grid, TextField, CircularProgress, Alert } from "@mui/material";
import { ApiHelper, Locale, UserHelper } from "@churchapps/apphelper";
import { ChurchInterface, FundInterface, ArrayHelper, QuestionInterface } from "@churchapps/helpers";
import { loadPayengine } from "payengine";

declare global {
    interface Window {
        pe?: any;
    }
    namespace JSX {
        interface IntrinsicElements {
            'pay-engine': {
                type?: string;
                'merchant-id'?: string;
                [key: string]: any;
            };
        }
    }
}

interface Props {
    churchId: string;
    question: QuestionInterface;
}

export const FormPayEnginePayment = forwardRef((props: Props, ref) => {
    const [email, setEmail] = React.useState<string>((ApiHelper.isAuthenticated && UserHelper.user.email) ? UserHelper.user.email : "");
    const [firstName, setFirstName] = React.useState<string>((ApiHelper.isAuthenticated && UserHelper.user.firstName) ? UserHelper.user.firstName : "");
    const [lastName, setLastName] = React.useState<string>((ApiHelper.isAuthenticated && UserHelper.user.lastName) ? UserHelper.user.lastName : "");
    const [church, setChurch] = React.useState<ChurchInterface>();
    const [fund, setFund] = React.useState<FundInterface>();
    const [gateway, setGateway] = React.useState<any>(null);
    const [payEngineReady, setPayEngineReady] = React.useState(false);
    const [isProcessing, setIsProcessing] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const payEngineRef = React.useRef<any>(null);

    let amt = Number(props.question.choices?.find((c: any) => c.text === "Amount")?.value);
    let fundId = props.question.choices?.find((c: any) => c.text === "FundId")?.value;

    const getChurchData = () => {
        let fundId = props.question.choices?.find((c: any) => c.text === "FundId")?.value;
        ApiHelper.get("/churches/" + props.churchId, "MembershipApi").then((data: any) => {
            setChurch(data);
        });
        ApiHelper.get("/funds/churchId/" + props.churchId, "GivingApi").then((data: any) => {
            const result = ArrayHelper.getOne(data, "id", fundId);
            setFund(result);
        });
        ApiHelper.get(`/donate/gateways/${props.churchId}`, "GivingApi").then((response: any) => {
            const gateways = Array.isArray(response?.gateways) ? response.gateways : [];
            const kingdomFundingGateway = gateways.find((g: any) => g.provider?.toLowerCase() === "kingdomfunding");
            if (kingdomFundingGateway) {
                setGateway(kingdomFundingGateway);
                initializePayEngine(kingdomFundingGateway);
            }
        });
    };

    const initializePayEngine = (gatewayConfig: any) => {
        if (!gatewayConfig.publicKey) {
            console.error("PayEngine publicKey is missing from gateway configuration");
            setError("Payment gateway is not properly configured (missing public key). Please contact support.");
            return;
        }

        loadPayengine({
            publicKey: gatewayConfig.publicKey,
        }).then((pe: any) => {
            console.log("PayEngine loaded successfully");
            payEngineRef.current = pe;
            window.pe = pe;
            setPayEngineReady(true);
            setError(null);
        }).catch((err: any) => {
            console.error("PayEngine initialization error:", err);
            setError("Failed to initialize payment form. Please refresh the page.");
        });
    };

    const handlePayment = async () => {
        const validateErrors = validate();
        if (validateErrors.length > 0) {
            return { paymentSuccessful: false, errors: validateErrors };
        }

        if (!payEngineRef.current) {
            return { paymentSuccessful: false, errors: ["Payment form not ready. Please refresh and try again."] };
        }

        setIsProcessing(true);
        setError(null);

        try {
            const personData = { churchId: props.churchId, firstName, lastName, email };
            const person = await ApiHelper.post("/people/loadOrCreate", personData, "MembershipApi");

            const payEngineElement = document.querySelector("pay-engine") as any;
            if (!payEngineElement) {
                setIsProcessing(false);
                setError("Payment form not found. Please refresh and try again.");
                return { paymentSuccessful: false, errors: ["Payment form not found"] as string[] };
            }

            const tokenResponse = await payEngineElement.getToken();

            if (tokenResponse.error) {
                const errorMsg = tokenResponse.error.message || "Card tokenization failed";
                setIsProcessing(false);
                setError(errorMsg);
                return { paymentSuccessful: false, errors: [errorMsg] as string[] };
            }

            const token = tokenResponse.token;

            const paymentData = {
                amount: amt,
                token: token,
                personId: person.id,
                churchId: props.churchId,
                email: email,
                name: person.name.display,
                firstName,
                lastName,
                funds: [{ id: fundId, amount: amt, name: fund?.name }],
                provider: "kingdomfunding",
                gatewayId: gateway?.id
            };

            const churchObj = {
                name: church?.name,
                subDomain: church?.subDomain,
                churchURL: typeof window !== "undefined" && window.location.origin,
                logo: ""
            };

            const result = await ApiHelper.post("/donate/charge", { ...paymentData, church: churchObj }, "GivingApi");

            setIsProcessing(false);

            if (result?.status === "succeeded") {
                setError(null);
                return { paymentSuccessful: true, name: person?.name?.display || "", errors: [] as string[] };
            } else if (result?.status === "pending") {
                setError(null);
                return {
                    paymentSuccessful: true,
                    name: person?.name?.display || "",
                    errors: [] as string[],
                    status: "pending",
                    message: "Your payment is being processed and will be verified within 1-2 business days."
                };
            }

            if (result?.decline_code) {
                const declineMessage = mapPayEngineDeclineCode(result.decline_code);
                setError(declineMessage);
                return { paymentSuccessful: false, errors: [declineMessage] as string[] };
            }

            if (result?.raw?.message) {
                setError(result.raw.message);
                return { paymentSuccessful: false, errors: [result.raw.message] as string[] };
            }

            setError("Payment was not successful.");
            return { paymentSuccessful: false, errors: ["Payment was not successful."] as string[] };
        } catch (err: any) {
            setIsProcessing(false);
            let errorMsg = "An error occurred while processing your payment.";

            if (err?.code) {
                errorMsg = mapPayEngineErrorCode(err.code);
            } else if (err?.message) {
                errorMsg = err.message;
            }

            setError(errorMsg);
            return { paymentSuccessful: false, errors: [errorMsg] as string[] };
        }
    };

    const mapPayEngineDeclineCode = (code: string | number): string => {
        const declineCodes: Record<string | number, string> = {
            600: "Your card was declined. Please try another card.",
            601: "Your card has been blocked. Please contact your bank.",
            602: "This transaction type is not permitted on your card.",
            603: "This transaction has been flagged as suspicious. Please try again or contact your bank.",
            700: "Your card was declined. Please try another card.",
            701: "Insufficient funds. Please check your account balance.",
            702: "This card has been reported as lost. Please use another card.",
            703: "This card has been reported as stolen. Please use another card.",
            704: "Your card issuer has flagged this card as problematic.",
            705: "Your card has restrictions that prevent this transaction.",
            706: "Your card cannot be used for this transaction type.",
            800: "3D Secure verification is required. You will be redirected to your bank."
        };
        return declineCodes[code] || "Payment was declined. Please try another payment method.";
    };

    const mapPayEngineErrorCode = (code: string | number): string => {
        const errorCodes: Record<string | number, string> = {
            "card.declined": "Your card was declined.",
            "card.expired": "Your card has expired.",
            "card.invalid": "Invalid card number.",
            "card.cvc_invalid": "Invalid security code (CVV/CVC).",
            "processing_error": "An error occurred while processing your payment.",
            "timeout": "The request timed out. Please try again.",
            "connection_error": "A connection error occurred. Please check your internet and try again."
        };
        return errorCodes[code] || "An error occurred while processing your payment.";
    };

    const validate = () => {
        const result = [];
        if (!firstName) result.push(Locale.label("donation.donationForm.validate.firstName"));
        if (!lastName) result.push(Locale.label("donation.donationForm.validate.lastName"));
        if (!email) result.push(Locale.label("donation.donationForm.validate.email"));
        if (result.length === 0) {
            if (!email.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) result.push(Locale.label("donation.donationForm.validate.validEmail"));
        }
        return result;
    };

    useImperativeHandle(ref, () => ({
        handlePayment,
        questionId: props.question.id
    }));

    useEffect(getChurchData, []);

    return (
        <div style={{ backgroundColor: "#bdbdbd", padding: 35, borderRadius: 20 }}>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            <Grid container spacing={2}>
                <Grid size={{ xs: 12 }}>
                    <TextField
                        fullWidth
                        required
                        size="small"
                        margin="none"
                        style={{ backgroundColor: "white", borderRadius: "4px" }}
                        InputLabelProps={{ sx: { fontWeight: "bold" } }}
                        label={Locale.label("person.email")}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        disabled={isProcessing || (ApiHelper.isAuthenticated && UserHelper.user.email !== "")}
                    />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        required
                        size="small"
                        margin="none"
                        style={{ backgroundColor: "white", borderRadius: "4px" }}
                        InputLabelProps={{ sx: { fontWeight: "bold" } }}
                        label={Locale.label("person.firstName")}
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        disabled={isProcessing || (ApiHelper.isAuthenticated && UserHelper.user.firstName !== "")}
                    />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                        fullWidth
                        required
                        size="small"
                        margin="none"
                        style={{ backgroundColor: "white", borderRadius: "4px" }}
                        InputLabelProps={{ sx: { fontWeight: "bold" } }}
                        label={Locale.label("person.lastName")}
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        disabled={isProcessing || (ApiHelper.isAuthenticated && UserHelper.user.lastName !== "")}
                    />
                </Grid>
                <Grid size={{ xs: 12 }}>
                    <Box sx={{ backgroundColor: "white", padding: 1.5, borderRadius: 1, color: "gray", fontWeight: "bold", fontSize: 18 }}>
                        $ {amt}
                    </Box>
                </Grid>
                <Grid size={{ xs: 12 }}>
                    {payEngineReady ? (
                        <div style={{ backgroundColor: "white", borderRadius: 5, overflow: "hidden" }}>
                            {React.createElement('pay-engine' as any, {
                                type: "payment",
                                "hide-email": true,
                                "hide-name": true,
                                "hide-amount": true,
                                "hide-submit": true,
                                ...(gateway?.merchantId && { "merchant-id": gateway.merchantId }),
                                ...(gateway?.merchant_id && { "merchant-id": gateway.merchant_id }),
                            })}
                        </div>
                    ) : (
                        <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", padding: 2, backgroundColor: "white", borderRadius: 1 }}>
                            <CircularProgress size={24} />
                            <span style={{ marginLeft: 10 }}>Loading payment form...</span>
                        </Box>
                    )}
                </Grid>
            </Grid>
        </div>
    );
});

FormPayEnginePayment.displayName = "FormPayEnginePayment";
