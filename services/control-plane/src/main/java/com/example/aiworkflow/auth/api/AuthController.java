package com.example.aiworkflow.auth.api;

import com.example.aiworkflow.auth.application.AuthService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for user authentication, session token lifecycle, and current-user profile lookup.
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;
    private final CurrentUser currentUser;

    public AuthController(AuthService authService, CurrentUser currentUser) {
        this.authService = authService;
        this.currentUser = currentUser;
    }

    /**
     * Registers a new user account, issues an access token, and sets the refresh token cookie.
     *
     * @param request registration payload containing email, password, and display name
     * @param response HTTP servlet response used to attach the refresh token cookie
     * @return access token response for the newly created user
     */
    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public AuthDtos.TokenResponse register(
            @Valid @RequestBody AuthDtos.RegisterRequest request, HttpServletResponse response) {
        return authService.register(request.email(), request.password(), request.displayName(), response);
    }

    /**
     * Authenticates an existing user by email and password, issuing a new access token and refresh cookie.
     *
     * @param request login credentials
     * @param response HTTP servlet response used to attach the refresh token cookie
     * @return access token response for the authenticated session
     */
    @PostMapping("/login")
    public AuthDtos.TokenResponse login(
            @Valid @RequestBody AuthDtos.LoginRequest request, HttpServletResponse response) {
        return authService.login(request.email(), request.password(), response);
    }

    /**
     * Exchanges a valid refresh token cookie for a rotated access token and refresh token.
     *
     * @param request HTTP servlet request carrying the refresh token cookie
     * @param response HTTP servlet response used to rotate the refresh token cookie
     * @return refreshed access token response
     */
    @PostMapping("/refresh")
    public AuthDtos.TokenResponse refresh(HttpServletRequest request, HttpServletResponse response) {
        return authService.refresh(request, response);
    }

    /**
     * Revokes the active refresh session for the authenticated user and clears the refresh cookie.
     *
     * @param request HTTP servlet request carrying the refresh token cookie
     * @param response HTTP servlet response used to clear the refresh token cookie
     */
    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(HttpServletRequest request, HttpServletResponse response) {
        authService.logout(currentUser.requireUserId(), request, response);
    }

    /**
     * Returns profile information for the currently authenticated user.
     *
     * @return current user details
     */
    @GetMapping("/me")
    public AuthDtos.MeResponse me() {
        return authService.me(currentUser.requireUserId());
    }
}
